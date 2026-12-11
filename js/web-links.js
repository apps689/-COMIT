// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { 
  onAuthStateChanged, signOut 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { 
  collection, onSnapshot, doc, deleteDoc, setDoc, updateDoc, writeBatch, serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { db, auth } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

// ชุดสิทธิ์ย่อยสำเร็จรูป (กด 1 คลิกเพื่อเพิ่มทันที)
const SUB_PERM_PRESETS = [
  {
    suffix: 'view',
    icon: 'fa-eye',
    label: 'ดูข้อมูลและประวัติ',
    desc: 'เปิดดูรายการข้อมูลและประวัติย้อนหลังภายในบริการนี้',
    defaultAllowed: true
  },
  {
    suffix: 'create',
    icon: 'fa-plus-circle',
    label: 'เพิ่ม / บันทึกข้อมูล',
    desc: 'กรอกและบันทึกรายการใหม่เข้าสู่ระบบ',
    defaultAllowed: true
  },
  {
    suffix: 'edit',
    icon: 'fa-pen-to-square',
    label: 'แก้ไขข้อมูล',
    desc: 'แก้ไขเปลี่ยนแปลงรายละเอียดข้อมูลที่บันทึกไว้แล้ว',
    defaultAllowed: false
  },
  {
    suffix: 'delete',
    icon: 'fa-trash',
    label: 'ลบข้อมูล',
    desc: 'ลบรายการข้อมูลออกจากระบบ',
    defaultAllowed: false
  },
  {
    suffix: 'approve',
    icon: 'fa-circle-check',
    label: 'อนุมัติ / ตรวจสอบรายการ',
    desc: 'กดยืนยัน อนุมัติ หรือตรวจสอบความถูกต้องของรายการ',
    defaultAllowed: false
  },
  {
    suffix: 'export',
    icon: 'fa-print',
    label: 'พิมพ์ / ส่งออกรายงาน',
    desc: 'สั่งพิมพ์เอกสารหรือดาวน์โหลดไฟล์สรุปผล',
    defaultAllowed: true
  },
  {
    suffix: 'manage',
    icon: 'fa-sliders',
    label: 'ตั้งค่าและจัดการระบบ',
    desc: 'จัดการโครงสร้างข้อมูลหลักและการตั้งค่าของบริการ',
    defaultAllowed: false
  }
];

// ชุดไอคอน Font Awesome ที่จำเป็นสำหรับสิทธิ์ย่อย (กระชับ 20 ไอคอนหลัก)
const ESSENTIAL_SUB_PERM_ICONS = [
  { icon: 'fa-key', label: 'สิทธิ์ทั่วไป' },
  { icon: 'fa-eye', label: 'ดูข้อมูล' },
  { icon: 'fa-plus-circle', label: 'เพิ่มข้อมูล' },
  { icon: 'fa-pen-to-square', label: 'แก้ไขข้อมูล' },
  { icon: 'fa-trash', label: 'ลบข้อมูล' },
  { icon: 'fa-circle-check', label: 'อนุมัติ / ยืนยัน' },
  { icon: 'fa-check-double', label: 'ตรวจสอบครบถ้วน' },
  { icon: 'fa-print', label: 'พิมพ์เอกสาร' },
  { icon: 'fa-file-export', label: 'ส่งออกรายงาน' },
  { icon: 'fa-file-arrow-up', label: 'อัปโหลดไฟล์' },
  { icon: 'fa-clipboard-check', label: 'ประเมิน / ตรวจผล' },
  { icon: 'fa-signature', label: 'ลงนาม / รับรอง' },
  { icon: 'fa-stamp', label: 'ประทับตรา / ผ่านเกณฑ์' },
  { icon: 'fa-sliders', label: 'ตั้งค่าระบบ' },
  { icon: 'fa-users-gear', label: 'จัดการผู้ใช้งาน' },
  { icon: 'fa-user-check', label: 'เช็กชื่อ / อนุมัติบุคคล' },
  { icon: 'fa-calendar-check', label: 'อนุมัติวันลา / ตาราง' },
  { icon: 'fa-lock', label: 'จำกัดสิทธิ์ / ล็อกข้อมูล' },
  { icon: 'fa-shield-halved', label: 'สิทธิ์ผู้ดูแล' },
  { icon: 'fa-bell', label: 'แจ้งเตือน / ประกาศ' }
];

// ชุดไอคอน Font Awesome 6 Free Solid ครอบคลุมทุกหมวดบริการสถานศึกษา
const availableIcons = [
  "fa-graduation-cap", "fa-school", "fa-chalkboard-user", "fa-user-graduate", "fa-user-tie",
  "fa-user-shield", "fa-user-check", "fa-user-pen", "fa-users", "fa-users-gear",
  "fa-people-group", "fa-id-card", "fa-id-badge", "fa-address-book", "fa-book",
  "fa-book-open", "fa-book-atlas", "fa-bookmark", "fa-award", "fa-medal",
  "fa-trophy", "fa-certificate",
  "fa-file-pen", "fa-file-lines", "fa-file-pdf", "fa-file-word", "fa-file-excel",
  "fa-file-csv", "fa-file-invoice", "fa-file-invoice-dollar", "fa-file-contract", "fa-file-signature",
  "fa-file-circle-check", "fa-file-arrow-up", "fa-folder-open", "fa-folder-tree", "fa-clipboard-check",
  "fa-clipboard-list", "fa-list-check", "fa-square-check", "fa-check-double", "fa-signature",
  "fa-stamp", "fa-pen-to-square", "fa-note-sticky",
  "fa-chart-column", "fa-chart-bar", "fa-chart-line", "fa-chart-pie", "fa-chart-area",
  "fa-gauge-high", "fa-table-list", "fa-table-cells", "fa-database", "fa-server",
  "fa-magnifying-glass-chart",
  "fa-calendar-days", "fa-calendar-check", "fa-calendar-plus", "fa-calendar-week", "fa-clock",
  "fa-stopwatch", "fa-hourglass-half", "fa-bell", "fa-bell-concierge",
  "fa-bus", "fa-bus-simple", "fa-van-shuttle", "fa-car", "fa-route",
  "fa-map-location-dot", "fa-location-dot", "fa-compass", "fa-plane", "fa-train",
  "fa-flag", "fa-earth-asia",
  "fa-building", "fa-building-columns", "fa-landmark", "fa-door-open", "fa-door-closed",
  "fa-house", "fa-warehouse", "fa-lightbulb", "fa-plug", "fa-plug-circle-check",
  "fa-bolt", "fa-fan", "fa-temperature-half", "fa-faucet-drip", "fa-wifi",
  "fa-broom", "fa-recycle", "fa-trash-can",
  "fa-box", "fa-boxes-stacked", "fa-box-open", "fa-dolly", "fa-truck",
  "fa-truck-ramp-box", "fa-barcode", "fa-qrcode", "fa-tag", "fa-tags",
  "fa-cart-shopping", "fa-bag-shopping", "fa-store",
  "fa-laptop-code", "fa-laptop", "fa-desktop", "fa-display", "fa-mobile-screen",
  "fa-tablet-screen-button", "fa-microchip", "fa-print", "fa-camera", "fa-video",
  "fa-images", "fa-photo-film", "fa-globe", "fa-link", "fa-cloud",
  "fa-cloud-arrow-up", "fa-code", "fa-terminal", "fa-robot",
  "fa-gear", "fa-gears", "fa-sliders", "fa-wrench", "fa-screwdriver-wrench",
  "fa-hammer", "fa-toolbox", "fa-lock", "fa-unlock", "fa-key",
  "fa-shield-halved", "fa-eye", "fa-fingerprint",
  "fa-bullhorn", "fa-newspaper", "fa-envelope", "fa-paper-plane", "fa-comment-dots",
  "fa-comments", "fa-phone", "fa-headset", "fa-circle-info", "fa-circle-question",
  "fa-triangle-exclamation", "fa-kit-medical", "fa-heart-pulse", "fa-fire-extinguisher", "fa-coins",
  "fa-wallet", "fa-receipt", "fa-hand-holding-dollar", "fa-utensils", "fa-star",
  "fa-heart", "fa-thumbs-up"
];

const colorPresets = [
  { name: "ทอง Admin", iconColor: "#f1c40f", g1: "#3a2e05", g2: "#1c1906", btnColor: "#f1c40f" },
  { name: "ฟ้า Teal", iconColor: "#38bdf8", g1: "#0f3742", g2: "#0d202d", btnColor: "#38bdf8" },
  { name: "เขียว Emerald", iconColor: "#2ecc71", g1: "#0d3324", g2: "#051f16", btnColor: "#2ecc71" },
  { name: "ม่วง Neon", iconColor: "#c084fc", g1: "#351547", g2: "#1d0b29", btnColor: "#c084fc" },
  { name: "ส้ม Flame", iconColor: "#fb923c", g1: "#471d07", g2: "#260e03", btnColor: "#fb923c" },
  { name: "ชมพู Rose", iconColor: "#f472b6", g1: "#420e2a", g2: "#240616", btnColor: "#f472b6" }
];

let selectedIconClass = "fa-user-shield";
let loadedServicesCache = [];
let unsubscribeServicesListener = null;

let globalLoader, logoutBtn, adminUserName;
let webLinkTitleInput, webLinkUrlInput, serviceDescInput, serviceFeaturesInput, requiredRoleInput, serviceDefaultAllowedInput, iconGridContainer, searchIconInput, customIconClassInput, selectedIconDisplay, selectedIconDisplayBox, selectedIconNameText, serviceKeyInput, serviceOrderInput, iconColorInput, gradColor1Input, gradColor2Input, btnColorInput, presetColorsContainer, saveWebLinkBtn, adminWebLinksList;
let formTitleText, cancelEditBtn, editingDocId, saveBtnIcon, saveBtnText;
let subPermissionsListContainer, addSubPermissionRowBtn, subPermPresetChips, quickSubPermInput, quickSubPermAddBtn;

document.addEventListener('DOMContentLoaded', async () => {
  const currentRole = localStorage.getItem('userRole');
  if (currentRole !== 'admin') {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์เข้าถึง',
      message: 'เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถเข้าถึงหน้านี้ได้',
      type: 'warning'
    });
    window.location.href = 'login.html';
    return;
  }

  if (SCHOOL_INFO?.name) {
    document.title = `จัดการบริการระบบ - ${SCHOOL_INFO.name}`;
    const schoolNameDisplay = document.getElementById('schoolNameDisplay');
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
    }
  }

  globalLoader = document.getElementById('globalLoader');
  logoutBtn = document.getElementById('logoutBtn');
  adminUserName = document.getElementById('adminUserName');

  webLinkTitleInput = document.getElementById('webLinkTitleInput');
  webLinkUrlInput = document.getElementById('webLinkUrlInput');
  serviceDescInput = document.getElementById('serviceDescInput');
  serviceFeaturesInput = document.getElementById('serviceFeaturesInput');
  requiredRoleInput = document.getElementById('requiredRoleInput');
  serviceDefaultAllowedInput = document.getElementById('serviceDefaultAllowedInput');
  iconGridContainer = document.getElementById('iconGridContainer');
  searchIconInput = document.getElementById('searchIconInput');
  customIconClassInput = document.getElementById('customIconClassInput');
  selectedIconDisplay = document.getElementById('selectedIconDisplay');
  selectedIconDisplayBox = document.getElementById('selectedIconDisplayBox');
  selectedIconNameText = document.getElementById('selectedIconNameText');
  serviceKeyInput = document.getElementById('serviceKeyInput');
  serviceOrderInput = document.getElementById('serviceOrderInput');

  iconColorInput = document.getElementById('iconColorInput');
  gradColor1Input = document.getElementById('gradColor1Input');
  gradColor2Input = document.getElementById('gradColor2Input');
  btnColorInput = document.getElementById('btnColorInput');
  presetColorsContainer = document.getElementById('presetColorsContainer');

  saveWebLinkBtn = document.getElementById('saveWebLinkBtn');
  adminWebLinksList = document.getElementById('adminWebLinksList');

  formTitleText = document.getElementById('formTitleText');
  cancelEditBtn = document.getElementById('cancelEditBtn');
  editingDocId = document.getElementById('editingDocId');
  saveBtnIcon = document.getElementById('saveBtnIcon');
  saveBtnText = document.getElementById('saveBtnText');

  subPermissionsListContainer = document.getElementById('subPermissionsListContainer');
  addSubPermissionRowBtn = document.getElementById('addSubPermissionRowBtn');
  subPermPresetChips = document.getElementById('subPermPresetChips');
  quickSubPermInput = document.getElementById('quickSubPermInput');
  quickSubPermAddBtn = document.getElementById('quickSubPermAddBtn');

  initTheme();
  setupUserInfo();
  renderIconGrid();
  renderColorPresets();
  renderSubPermPresets();
  setupQuickSubPermControls();
  setupIconSearchAndColor();
  updateSelectedIcon(selectedIconClass);

  if (addSubPermissionRowBtn) {
    addSubPermissionRowBtn.onclick = () => addSubPermissionRow({}, true);
  }

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      localStorage.setItem('isInspectorLoggedIn', 'false');
      localStorage.removeItem('inspectorName');
      localStorage.removeItem('userRole');
      await showSystemDialog({
        title: 'เซสชันหมดอายุ',
        message: 'กรุณาเข้าสู่ระบบใหม่อีกครั้ง',
        type: 'warning'
      });
      window.location.href = 'login.html';
      return;
    }

    listenToServicesRealtime();
  });

  if (saveWebLinkBtn) saveWebLinkBtn.onclick = handleSaveService;
  if (cancelEditBtn) cancelEditBtn.onclick = resetFormToCreateState;

  if (logoutBtn) {
    logoutBtn.onclick = async () => {
      const isConfirmed = await showSystemDialog({
        title: 'ยืนยันการออกจากระบบ',
        message: 'คุณต้องการออกจากระบบผู้ดูแลระบบใช่หรือไม่?',
        type: 'warning',
        isConfirm: true
      });

      if (isConfirmed) {
        localStorage.setItem('isInspectorLoggedIn', 'false');
        localStorage.removeItem('inspectorName');
        localStorage.removeItem('userRole');
        localStorage.removeItem('assignedRooms');
        localStorage.removeItem('userPermissions');
        localStorage.removeItem('allowedServices');
        localStorage.removeItem('isImpersonating');
        localStorage.removeItem('adminBackupSession');
        try {
          await signOut(auth);
        } catch (err) {
          console.warn("Sign out warning:", err);
        }
        window.location.href = 'login.html';
      }
    };
  }
});

// -------------------------------------------------------------
// ปรับรูปแบบชื่อคลาสไอคอน Font Awesome ให้เป็น fa-... เสมอ
// -------------------------------------------------------------
function normalizeFaIcon(rawIcon, fallback = 'fa-key') {
  const clean = (rawIcon || '').trim().replace(/^fa-solid\s+/i, '');
  if (!clean) return fallback;
  return clean.startsWith('fa-') ? clean : `fa-${clean}`;
}

// -------------------------------------------------------------
// ป็อปอัพเลือกไอคอนสำหรับสิทธิ์ย่อย (เฉพาะไอคอนที่จำเป็น)
// -------------------------------------------------------------
function openSubPermIconPicker(currentIcon = 'fa-key', onSelectCallback = null) {
  let modal = document.getElementById('subPermIconPickerModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'subPermIconPickerModal';
    modal.className = 'quick-modal-backdrop';
    modal.style.cssText = 'display:none; z-index:9999;';
    modal.innerHTML = `
      <div class="quick-modal-card" style="max-width: 400px;">
        <div class="quick-modal-header">
          <h3><i class="fa-solid fa-icons" style="color: #38bdf8;"></i> <span>เลือกไอคอนสิทธิ์ย่อย</span></h3>
          <button type="button" id="closeSubPermIconModalBtn" class="quick-modal-close">&times;</button>
        </div>
        <div id="subPermEssentialIconsGrid" style="display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px;"></div>
        <div style="display: flex; gap: 6px; align-items: center;">
          <input type="text" id="subPermCustomIconInput" class="custom-input" placeholder="หรือพิมพ์คลาส เช่น fa-file-pdf" style="font-size: 0.8rem; padding: 6px 10px;">
          <button type="button" id="applySubPermCustomIconBtn" class="btn-quick-add-perm" style="white-space: nowrap; padding: 6px 12px; font-size: 0.8rem;">ใช้ไอคอน</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
  }

  const gridEl = modal.querySelector('#subPermEssentialIconsGrid');
  const customInput = modal.querySelector('#subPermCustomIconInput');
  const applyBtn = modal.querySelector('#applySubPermCustomIconBtn');
  const closeBtn = modal.querySelector('#closeSubPermIconModalBtn');
  const activeIcon = normalizeFaIcon(currentIcon, 'fa-key');

  const closeModal = () => { modal.style.display = 'none'; };

  if (gridEl) {
    gridEl.innerHTML = ESSENTIAL_SUB_PERM_ICONS.map(item => {
      const isSelected = item.icon === activeIcon;
      return `
        <button type="button" class="subperm-essential-icon-btn" data-icon="${item.icon}" title="${escapeHtml(item.label)} (${item.icon})" style="
          height: 44px;
          border-radius: 10px;
          border: 1.5px solid ${isSelected ? '#38bdf8' : 'rgba(255,255,255,0.12)'};
          background: ${isSelected ? 'rgba(56, 189, 248, 0.2)' : 'rgba(0,0,0,0.28)'};
          color: ${isSelected ? '#38bdf8' : '#e2e8f0'};
          font-size: 1.05rem;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.15s ease;
        ">
          <i class="fa-solid ${item.icon}"></i>
        </button>
      `;
    }).join('');

    gridEl.querySelectorAll('.subperm-essential-icon-btn').forEach(btn => {
      btn.onclick = () => {
        const chosen = btn.dataset.icon;
        if (onSelectCallback) onSelectCallback(chosen);
        closeModal();
      };
    });
  }

  if (customInput) {
    customInput.value = activeIcon;
    customInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = normalizeFaIcon(customInput.value, 'fa-key');
        if (onSelectCallback) onSelectCallback(chosen);
        closeModal();
      }
    };
  }

  if (applyBtn) {
    applyBtn.onclick = () => {
      const chosen = normalizeFaIcon(customInput?.value, 'fa-key');
      if (onSelectCallback) onSelectCallback(chosen);
      closeModal();
    };
  }

  if (closeBtn) closeBtn.onclick = closeModal;
  modal.onclick = (e) => { if (e.target === modal) closeModal(); };
  modal.style.display = 'flex';
}

// -------------------------------------------------------------
// ป็อปอัพพรีวิวบริการ (สร้าง Modal อัตโนมัติ + แปลงพาธอัตโนมัติไม่ติด 404)
// -------------------------------------------------------------
function resolvePreviewUrl(rawUrl) {
  const clean = (rawUrl || '').trim();
  if (!clean || clean === '#') return '#';
  if (/^(https?:\/\/|\/|\.\.\/)/i.test(clean)) {
    return clean;
  }
  const pathSegments = window.location.pathname.split('/').filter(Boolean);
  const isInSubFolder = pathSegments.length > 1;
  return isInSubFolder ? `../${clean}` : clean;
}

function ensureServicePreviewModalExists() {
  let modal = document.getElementById('servicePreviewModal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'servicePreviewModal';
  modal.style.cssText = `
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(10, 14, 22, 0.78);
    backdrop-filter: blur(5px);
    -webkit-backdrop-filter: blur(5px);
    z-index: 2147483640;
    align-items: center;
    justify-content: center;
    padding: 16px;
    font-family: 'Kanit', sans-serif;
  `;

  modal.innerHTML = `
    <div style="
      background: #1a202c;
      color: #f7fafc;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 20px;
      width: 100%;
      max-width: 460px;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
    ">
      <div id="previewModalBanner" style="
        padding: 22px 20px 18px;
        background: linear-gradient(135deg, #0d3324 0%, #0d202d 100%);
        position: relative;
        display: flex;
        align-items: center;
        gap: 14px;
      ">
        <div id="previewModalIconBox" style="
          width: 56px;
          height: 56px;
          border-radius: 16px;
          background: rgba(0, 0, 0, 0.35);
          border: 1px solid rgba(255, 255, 255, 0.15);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 1.65rem;
          color: #2ecc71;
          flex-shrink: 0;
        ">
          <i id="previewModalIcon" class="fa-solid fa-user-shield"></i>
        </div>
        <div style="flex: 1; min-width: 0; padding-right: 26px;">
          <span id="previewModalRoleBadge" style="
            display: inline-block;
            font-size: 0.74rem;
            padding: 2px 9px;
            border-radius: 999px;
            margin-bottom: 6px;
            font-weight: 500;
          ">🔒 สมาชิกทั่วไป (Member)</span>
          <h3 id="previewModalTitle" style="margin: 0; font-size: 1.15rem; font-weight: 600; color: #ffffff; word-break: break-word;">ชื่อบริการ</h3>
        </div>
        <button type="button" id="closePreviewModalBtn" title="ปิดหน้าต่างพรีวิว" style="
          position: absolute;
          top: 14px;
          right: 14px;
          width: 32px;
          height: 32px;
          border-radius: 50%;
          border: 1px solid rgba(255, 255, 255, 0.2);
          background: rgba(0, 0, 0, 0.35);
          color: #ffffff;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 1rem;
        ">&times;</button>
      </div>

      <div style="padding: 20px;">
        <p id="previewModalDesc" style="margin: 0 0 14px; font-size: 0.92rem; color: #cbd5e1; line-height: 1.6;"></p>

        <div id="previewModalFeaturesWrap" style="
          display: none;
          background: rgba(255, 255, 255, 0.04);
          border: 1px solid rgba(255, 255, 255, 0.09);
          border-radius: 12px;
          padding: 12px 14px;
          margin-bottom: 14px;
        ">
          <div style="font-size: 0.82rem; font-weight: 600; color: #38bdf8; margin-bottom: 6px;">
            <i class="fa-solid fa-list-check"></i> ฟีเจอร์หลักของบริการ
          </div>
          <ul id="previewModalFeaturesList" style="margin: 0; padding-left: 20px; font-size: 0.85rem; color: #e2e8f0; line-height: 1.6;"></ul>
        </div>

        <div style="
          font-size: 0.78rem;
          color: #94a3b8;
          background: rgba(0, 0, 0, 0.25);
          padding: 8px 12px;
          border-radius: 8px;
          margin-bottom: 18px;
          word-break: break-all;
        ">
          <i class="fa-solid fa-link"></i> ลิงก์ปลายทาง: <span id="previewModalUrl" style="color: #7dd3fc;">-</span>
        </div>

        <div style="display: flex; gap: 10px; justify-content: flex-end;">
          <button type="button" id="cancelPreviewModalBtn" style="
            padding: 9px 16px;
            border-radius: 10px;
            border: 1px solid rgba(255, 255, 255, 0.2);
            background: rgba(255, 255, 255, 0.06);
            color: #e2e8f0;
            font-family: 'Kanit', sans-serif;
            font-size: 0.9rem;
            cursor: pointer;
          ">ปิดพรีวิว</button>
          <a id="previewModalOpenLinkBtn" href="#" target="_blank" rel="noopener noreferrer" style="
            padding: 9px 18px;
            border-radius: 10px;
            background: #2ecc71;
            color: #0f172a;
            font-weight: 600;
            font-family: 'Kanit', sans-serif;
            font-size: 0.9rem;
            text-decoration: none;
            display: inline-flex;
            align-items: center;
            gap: 6px;
          ">
            <i class="fa-solid fa-arrow-up-right-from-square"></i>
            <span>ทดลองเปิดลิงก์</span>
          </a>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  return modal;
}

function openServicePreviewModal(serviceItem) {
  if (!serviceItem) return;
  const modal = ensureServicePreviewModalExists();

  const banner = modal.querySelector('#previewModalBanner');
  const iconBox = modal.querySelector('#previewModalIconBox');
  const iconEl = modal.querySelector('#previewModalIcon');
  const roleBadge = modal.querySelector('#previewModalRoleBadge');
  const titleEl = modal.querySelector('#previewModalTitle');
  const descEl = modal.querySelector('#previewModalDesc');
  const featuresWrap = modal.querySelector('#previewModalFeaturesWrap');
  const featuresList = modal.querySelector('#previewModalFeaturesList');
  const urlEl = modal.querySelector('#previewModalUrl');
  const openLinkBtn = modal.querySelector('#previewModalOpenLinkBtn');

  const g1 = serviceItem.gradColor1 || '#0d3324';
  const g2 = serviceItem.gradColor2 || '#0d202d';
  const iconColor = serviceItem.iconColor || '#2ecc71';
  const btnColor = serviceItem.btnColor || iconColor;

  if (banner) banner.style.background = `linear-gradient(135deg, ${g1} 0%, ${g2} 100%)`;
  if (iconBox) iconBox.style.color = iconColor;
  if (iconEl) iconEl.className = `fa-solid ${serviceItem.icon || 'fa-user-shield'}`;
  if (titleEl) titleEl.textContent = serviceItem.title || 'ไม่มีชื่อบริการ';
  if (descEl) descEl.textContent = serviceItem.desc || 'ไม่มีคำอธิบายเพิ่มเติมสำหรับบริการนี้';
  if (urlEl) urlEl.textContent = serviceItem.url || '-';

  if (roleBadge) {
    if (serviceItem.requiredRole === 'admin') {
      roleBadge.innerHTML = '👑 เฉพาะผู้ดูแลระบบ (Admin Only)';
      roleBadge.style.background = 'rgba(229, 62, 62, 0.25)';
      roleBadge.style.color = '#fc8181';
    } else {
      roleBadge.innerHTML = '🔒 สมาชิกทั่วไป (Member)';
      roleBadge.style.background = 'rgba(241, 196, 15, 0.2)';
      roleBadge.style.color = '#f1c40f';
    }
  }

  const features = Array.isArray(serviceItem.features)
    ? serviceItem.features
    : (typeof serviceItem.features === 'string' && serviceItem.features.trim()
        ? serviceItem.features.split('\n').map(s => s.trim()).filter(Boolean)
        : []);

  if (features.length > 0 && featuresWrap && featuresList) {
    featuresWrap.style.display = 'block';
    featuresList.innerHTML = features.map(f => `<li>${escapeHtml(f)}</li>`).join('');
  } else if (featuresWrap) {
    featuresWrap.style.display = 'none';
  }

  if (openLinkBtn) {
    const resolvedHref = resolvePreviewUrl(serviceItem.url);
    if (resolvedHref && resolvedHref !== '#') {
      openLinkBtn.href = resolvedHref;
      openLinkBtn.style.pointerEvents = 'auto';
      openLinkBtn.style.opacity = '1';
    } else {
      openLinkBtn.href = '#';
      openLinkBtn.style.pointerEvents = 'none';
      openLinkBtn.style.opacity = '0.5';
    }
    openLinkBtn.style.background = btnColor;
  }

  const closeModal = () => { modal.style.display = 'none'; };
  const closeBtn = modal.querySelector('#closePreviewModalBtn');
  const cancelBtn = modal.querySelector('#cancelPreviewModalBtn');
  if (closeBtn) closeBtn.onclick = closeModal;
  if (cancelBtn) cancelBtn.onclick = closeModal;
  modal.onclick = (e) => { if (e.target === modal) closeModal(); };

  modal.style.display = 'flex';
}

// -------------------------------------------------------------
// ป็อปอัพแจ้งเตือน / ยืนยันแบบกำหนดเอง (แทน alert / confirm)
// -------------------------------------------------------------
function showSystemDialog({ title = 'แจ้งเตือน', message = '', type = 'info', isConfirm = false }) {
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
      success: { bg: 'rgba(46, 204, 113, 0.16)', color: '#2ecc71', icon: 'fa-circle-check' },
      warning: { bg: 'rgba(251, 191, 36, 0.16)', color: '#fbbf24', icon: 'fa-triangle-exclamation' },
      danger:  { bg: 'rgba(229, 62, 62, 0.18)',  color: '#fc8181', icon: 'fa-trash-can' },
      info:    { bg: 'rgba(56, 189, 248, 0.16)', color: '#38bdf8', icon: 'fa-circle-info' }
    };
    const style = themeMap[type] || themeMap.info;

    iconWrap.style.background = style.bg;
    iconWrap.style.color = style.color;
    iconEl.className = `fa-solid ${style.icon}`;
    titleEl.textContent = title;
    msgEl.textContent = message;

    cancelBtn.style.display = isConfirm ? 'inline-block' : 'none';
    confirmBtn.textContent = isConfirm ? 'ยืนยัน' : 'ตกลง';
    confirmBtn.style.background = type === 'danger' ? '#e53e3e' : '';

    const cleanup = (result) => {
      modal.style.display = 'none';
      resolve(result);
    };

    confirmBtn.onclick = () => cleanup(true);
    cancelBtn.onclick = () => cleanup(false);
    modal.style.display = 'flex';
  });
}

// -------------------------------------------------------------
// ฟังก์ชันซิงก์สี Hex (#2ecc71) และตัวเลือกสี
// -------------------------------------------------------------
function normalizeHexColor(val) {
  if (!val) return null;
  let hex = val.trim();
  if (!hex.startsWith('#')) hex = '#' + hex;
  if (/^#[0-9A-Fa-f]{6}$/.test(hex)) return hex.toLowerCase();
  if (/^#[0-9A-Fa-f]{3}$/.test(hex)) {
    const r = hex[1], g = hex[2], b = hex[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

function bindColorAndHexPair(colorEl, hexEl, onSyncCallback) {
  if (!colorEl || !hexEl) return;

  colorEl.addEventListener('input', () => {
    hexEl.value = colorEl.value.toLowerCase();
    if (onSyncCallback) onSyncCallback();
  });

  hexEl.addEventListener('input', () => {
    const validHex = normalizeHexColor(hexEl.value);
    if (validHex) {
      colorEl.value = validHex;
      if (onSyncCallback) onSyncCallback();
    }
  });

  hexEl.addEventListener('blur', () => {
    const validHex = normalizeHexColor(hexEl.value);
    hexEl.value = validHex || colorEl.value.toLowerCase();
  });
}

function setColorPairValue(colorId, hexId, hexValue) {
  const colorEl = document.getElementById(colorId);
  const hexEl = document.getElementById(hexId);
  const cleanHex = normalizeHexColor(hexValue) || '#2ecc71';
  if (colorEl) colorEl.value = cleanHex;
  if (hexEl) hexEl.value = cleanHex;
}

// -------------------------------------------------------------
// ปุ่มสิทธิ์ย่อยสำเร็จรูป 1 คลิก + ช่องพิมพ์เพิ่มไว (Enter)
// -------------------------------------------------------------
function getCurrentServicePrefix() {
  const rawKey = (serviceKeyInput?.value || editingDocId?.value || '').trim().replace(/[^a-zA-Z0-9_]/g, '');
  return rawKey || 'svc';
}

function renderSubPermPresets() {
  if (!subPermPresetChips) return;
  subPermPresetChips.innerHTML = SUB_PERM_PRESETS.map((p, idx) => `
    <button type="button" class="preset-perm-chip-btn" data-preset-idx="${idx}" title="${escapeHtml(p.desc)}">
      <i class="fa-solid ${p.icon}"></i>
      <span>+ ${escapeHtml(p.label)}</span>
    </button>
  `).join('');

  subPermPresetChips.querySelectorAll('.preset-perm-chip-btn').forEach(btn => {
    btn.onclick = () => {
      const preset = SUB_PERM_PRESETS[parseInt(btn.dataset.presetIdx, 10)];
      if (!preset) return;
      const prefix = getCurrentServicePrefix();
      addSubPermissionRow({
        label: preset.label,
        key: `${prefix}_${preset.suffix}`,
        icon: preset.icon,
        desc: preset.desc,
        defaultAllowed: preset.defaultAllowed
      });
    };
  });
}

function setupQuickSubPermControls() {
  const handleQuickAdd = () => {
    if (!quickSubPermInput) return;
    const label = quickSubPermInput.value.trim();
    if (!label) {
      quickSubPermInput.focus();
      return;
    }
    const prefix = getCurrentServicePrefix();
    const rowCount = subPermissionsListContainer ? subPermissionsListContainer.querySelectorAll('.sub-perm-row').length + 1 : 1;
    addSubPermissionRow({
      label,
      key: `${prefix}_perm_${rowCount}_${Date.now().toString(36).slice(-3)}`,
      icon: 'fa-key',
      desc: '',
      defaultAllowed: true
    });
    quickSubPermInput.value = '';
    quickSubPermInput.focus();
  };

  if (quickSubPermAddBtn) quickSubPermAddBtn.onclick = handleQuickAdd;
  if (quickSubPermInput) {
    quickSubPermInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleQuickAdd();
      }
    };
  }
}

function renderEmptySubPermHintIfNeeded() {
  if (!subPermissionsListContainer) return;
  const rows = subPermissionsListContainer.querySelectorAll('.sub-perm-row');
  const existingHint = subPermissionsListContainer.querySelector('.empty-subperm-hint');
  if (rows.length === 0) {
    if (!existingHint) {
      subPermissionsListContainer.innerHTML = `
        <div class="empty-subperm-hint" style="font-size: 0.8rem; color: var(--text-muted); text-align: center; padding: 10px; border: 1px dashed var(--border-color); border-radius: 8px;">
          ยังไม่ได้เพิ่มสิทธิ์ย่อย (คลิกปุ่มสำเร็จรูปด้านบน หรือพิมพ์ชื่อสิทธิ์แล้วกด Enter ได้เลย)
        </div>
      `;
    }
  } else if (existingHint) {
    existingHint.remove();
  }
}

function updateSwitchStatusLabel(checkboxEl, badgeEl) {
  if (!checkboxEl || !badgeEl) return;
  const isOn = checkboxEl.checked;
  badgeEl.textContent = isOn ? 'เปิดเป็นค่าเริ่มต้น' : 'ปิดเป็นค่าเริ่มต้น';
  badgeEl.style.color = isOn ? '#2ecc71' : '#94a3b8';
  badgeEl.style.background = isOn ? 'rgba(46, 204, 113, 0.14)' : 'rgba(148, 163, 184, 0.12)';
  badgeEl.style.borderColor = isOn ? 'rgba(46, 204, 113, 0.35)' : 'rgba(148, 163, 184, 0.25)';
}

function addSubPermissionRow(permData = null, focusLabel = false) {
  if (!subPermissionsListContainer) return;
  const existingHint = subPermissionsListContainer.querySelector('.empty-subperm-hint');
  if (existingHint) existingHint.remove();

  const row = document.createElement('div');
  row.className = 'sub-perm-row';
  row.style.cssText = `
    display: flex; flex-direction: column; gap: 6px;
    background: rgba(0,0,0,0.28); border: 1px solid rgba(255,255,255,0.1);
    border-radius: 9px; padding: 9px 12px;
  `;

  const labelVal = permData?.label || '';
  const keyVal = permData?.key || '';
  const descVal = permData?.desc || '';
  const iconVal = normalizeFaIcon(permData?.icon, 'fa-key');
  const defaultChecked = permData?.defaultAllowed === true;

  row.innerHTML = `
    <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
      <label title="คลิกเพื่อสลับว่าจะเปิดหรือปิดสิทธิ์นี้เป็นค่าเริ่มต้นสำหรับสมาชิกทั่วไปทุกคน" style="display: inline-flex; align-items: center; gap: 7px; cursor: pointer; flex-shrink: 0; user-select: none;">
        <input type="checkbox" class="sub-perm-default mini-switch" ${defaultChecked ? 'checked' : ''}>
        <span class="sub-perm-state-pill" style="
          font-size: 0.74rem;
          font-weight: 500;
          padding: 2px 8px;
          border-radius: 999px;
          border: 1px solid transparent;
          white-space: nowrap;
          transition: all 0.15s ease;
        "></span>
      </label>

      <input type="hidden" class="sub-perm-icon" value="${escapeHtml(iconVal)}">
      <button type="button" class="btn-pick-subperm-icon" title="เปลี่ยนไอคอนสิทธิ์ย่อย (${escapeHtml(iconVal)})" style="
        width: 34px; height: 34px; border-radius: 8px;
        background: rgba(56, 189, 248, 0.14); color: #38bdf8;
        border: 1px solid rgba(56, 189, 248, 0.35);
        display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; flex-shrink: 0; font-size: 0.92rem;
      ">
        <i class="fa-solid ${escapeHtml(iconVal)}"></i>
      </button>

      <input type="text" class="custom-input sub-perm-label" value="${escapeHtml(labelVal)}" placeholder="ชื่อสิทธิ์ เช่น บันทึกผลตรวจ / อนุมัติเบิก" style="flex: 2; min-width: 170px; font-size: 0.85rem; padding: 6px 10px;">

      <input type="text" class="custom-input sub-perm-desc" value="${escapeHtml(descVal)}" placeholder="คำอธิบายสั้นๆ (ไม่บังคับ)" style="flex: 2; min-width: 170px; font-size: 0.8rem; padding: 6px 10px; color: var(--text-muted);">

      <button type="button" class="btn-toggle-key" title="ตั้งค่ารหัสอ้างอิงสิทธิ์ (ขั้นสูง)" style="background: rgba(255,255,255,0.06); color: var(--text-muted); border: 1px solid var(--border-color); padding: 6px 9px; border-radius: 6px; cursor: pointer; flex-shrink: 0;">
        <i class="fa-solid fa-gear"></i>
      </button>

      <button type="button" class="btn-remove-sub-perm" title="ลบรายการสิทธิ์นี้" style="background: rgba(229, 62, 62, 0.2); color: #fc8181; border: 1px solid rgba(229, 62, 62, 0.5); padding: 6px 9px; border-radius: 6px; cursor: pointer; flex-shrink: 0;">
        <i class="fa-solid fa-trash"></i>
      </button>
    </div>

    <div class="sub-perm-advanced-box" style="display: none; align-items: center; gap: 8px; padding-top: 4px; border-top: 1px dashed rgba(255,255,255,0.08);">
      <span style="font-size: 0.75rem; color: var(--text-muted); white-space: nowrap;">รหัสอ้างอิงสิทธิ์ (Key):</span>
      <input type="text" class="custom-input sub-perm-key" value="${escapeHtml(keyVal)}" placeholder="สร้างอัตโนมัติหากเว้นว่าง" style="font-size: 0.78rem; padding: 4px 8px; color: #7dd3fc;">
    </div>
  `;

  const switchCb = row.querySelector('.sub-perm-default');
  const statePill = row.querySelector('.sub-perm-state-pill');
  updateSwitchStatusLabel(switchCb, statePill);
  if (switchCb) {
    switchCb.onchange = () => updateSwitchStatusLabel(switchCb, statePill);
  }

  const pickIconBtn = row.querySelector('.btn-pick-subperm-icon');
  const hiddenIconInput = row.querySelector('.sub-perm-icon');
  if (pickIconBtn && hiddenIconInput) {
    pickIconBtn.onclick = () => {
      openSubPermIconPicker(hiddenIconInput.value, (chosenIcon) => {
        const cleanIcon = normalizeFaIcon(chosenIcon, 'fa-key');
        hiddenIconInput.value = cleanIcon;
        pickIconBtn.title = `เปลี่ยนไอคอนสิทธิ์ย่อย (${cleanIcon})`;
        pickIconBtn.innerHTML = `<i class="fa-solid ${escapeHtml(cleanIcon)}"></i>`;
      });
    };
  }

  const toggleKeyBtn = row.querySelector('.btn-toggle-key');
  const advBox = row.querySelector('.sub-perm-advanced-box');
  if (toggleKeyBtn && advBox) {
    toggleKeyBtn.onclick = () => {
      advBox.style.display = advBox.style.display === 'none' ? 'flex' : 'none';
    };
  }

  const removeBtn = row.querySelector('.btn-remove-sub-perm');
  if (removeBtn) {
    removeBtn.onclick = () => {
      row.remove();
      renderEmptySubPermHintIfNeeded();
    };
  }

  subPermissionsListContainer.appendChild(row);
  if (focusLabel) {
    row.querySelector('.sub-perm-label')?.focus();
  }
}

function collectSubPermissionsFromForm(servicePrefix) {
  if (!subPermissionsListContainer) return [];
  const rows = [...subPermissionsListContainer.querySelectorAll('.sub-perm-row')];
  const result = [];
  const usedKeys = new Set();

  rows.forEach((row, idx) => {
    const label = row.querySelector('.sub-perm-label')?.value.trim() || '';
    if (!label) return;

    let rawKey = row.querySelector('.sub-perm-key')?.value.trim() || '';
    rawKey = rawKey.replace(/[^a-zA-Z0-9_]/g, '');

    let finalKey = rawKey || `${servicePrefix}_perm_${idx + 1}`;
    while (usedKeys.has(finalKey)) {
      finalKey = `${finalKey}_${idx + 1}`;
    }
    usedKeys.add(finalKey);

    const icon = normalizeFaIcon(row.querySelector('.sub-perm-icon')?.value, 'fa-key');
    const desc = row.querySelector('.sub-perm-desc')?.value.trim() || '';
    const defaultAllowed = row.querySelector('.sub-perm-default')?.checked === true;

    result.push({
      key: finalKey,
      label: label,
      icon: icon,
      desc: desc,
      defaultAllowed: defaultAllowed
    });
  });

  return result;
}

function clearSubPermissionsContainer() {
  if (!subPermissionsListContainer) return;
  subPermissionsListContainer.innerHTML = '';
  renderEmptySubPermHintIfNeeded();
}

// -------------------------------------------------------------
// Modal เพิ่ม/ลบสิทธิ์ย่อยบนการ์ดบริการโดยตรง
// -------------------------------------------------------------
function openQuickServicePermModal(serviceItem) {
  const modal = document.getElementById('quickServicePermModal');
  const titleEl = document.getElementById('quickModalServiceTitle');
  const presetsEl = document.getElementById('quickModalPresetChips');
  const customInput = document.getElementById('quickModalCustomInput');
  const addCustomBtn = document.getElementById('quickModalAddCustomBtn');
  const currentListEl = document.getElementById('quickModalCurrentList');
  const saveBtn = document.getElementById('saveQuickModalBtn');
  const cancelBtn = document.getElementById('cancelQuickModalBtn');
  const closeBtn = document.getElementById('closeQuickModalBtn');

  if (!modal || !currentListEl) return;

  titleEl.textContent = serviceItem.title || serviceItem.id;
  const prefix = (serviceItem.serviceKey && serviceItem.serviceKey !== 'custom' ? serviceItem.serviceKey : serviceItem.id)
    .replace(/[^a-zA-Z0-9_]/g, '') || 'svc';

  let workingPerms = Array.isArray(serviceItem.subPermissions)
    ? serviceItem.subPermissions.map(p => ({ ...p, icon: normalizeFaIcon(p.icon, 'fa-key') }))
    : [];

  function renderModalList() {
    if (workingPerms.length === 0) {
      currentListEl.innerHTML = `<div style="font-size: 0.8rem; color: var(--text-muted); text-align: center; padding: 12px;">ยังไม่มีสิทธิ์ย่อยในบริการนี้</div>`;
      return;
    }

    currentListEl.innerHTML = workingPerms.map((p, idx) => {
      const itemIcon = normalizeFaIcon(p.icon, 'fa-key');
      return `
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 8px; background: var(--card-bg); border: 1px solid var(--border-color);">
          <div style="display: flex; align-items: center; gap: 9px; min-width: 0; flex: 1;">
            <button type="button" class="quick-modal-icon-btn" data-idx="${idx}" title="เปลี่ยนไอคอน (${escapeHtml(itemIcon)})" style="
              width: 32px; height: 32px; border-radius: 8px;
              background: rgba(56, 189, 248, 0.14); color: #38bdf8;
              border: 1px solid rgba(56, 189, 248, 0.35);
              display: inline-flex; align-items: center; justify-content: center;
              cursor: pointer; flex-shrink: 0; font-size: 0.88rem;
            ">
              <i class="fa-solid ${escapeHtml(itemIcon)}"></i>
            </button>
            <div style="min-width: 0; flex: 1;">
              <div style="font-size: 0.85rem; font-weight: 500; color: var(--text-heading);">${escapeHtml(p.label)}</div>
              <div style="font-size: 0.74rem; color: ${p.defaultAllowed ? '#2ecc71' : '#94a3b8'}; margin-top: 2px;">
                ${p.defaultAllowed ? '● เปิดให้สมาชิกทั่วไปเป็นค่าเริ่มต้น' : '○ ปิดไว้เป็นค่าเริ่มต้น (ต้องเปิดสิทธิ์ให้รายคน)'}
              </div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
            <label style="display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-size: 0.74rem; color: ${p.defaultAllowed ? '#2ecc71' : '#94a3b8'};">
              <input type="checkbox" class="mini-switch quick-modal-default-cb" data-idx="${idx}" ${p.defaultAllowed ? 'checked' : ''}>
              <span>${p.defaultAllowed ? 'เปิด' : 'ปิด'}</span>
            </label>
            <button type="button" class="btn-remove-sub-perm quick-modal-del-btn" data-idx="${idx}" style="background: rgba(229,62,62,0.2); color: #fc8181; border: 1px solid rgba(229,62,62,0.45); padding: 4px 8px; border-radius: 6px; cursor: pointer;">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');

    currentListEl.querySelectorAll('.quick-modal-icon-btn').forEach(btn => {
      btn.onclick = () => {
        const i = parseInt(btn.dataset.idx, 10);
        if (!workingPerms[i]) return;
        openSubPermIconPicker(workingPerms[i].icon || 'fa-key', (chosenIcon) => {
          workingPerms[i].icon = normalizeFaIcon(chosenIcon, 'fa-key');
          renderModalList();
        });
      };
    });

    currentListEl.querySelectorAll('.quick-modal-default-cb').forEach(cb => {
      cb.onchange = () => {
        const i = parseInt(cb.dataset.idx, 10);
        if (workingPerms[i]) workingPerms[i].defaultAllowed = cb.checked;
        renderModalList();
      };
    });

    currentListEl.querySelectorAll('.quick-modal-del-btn').forEach(btn => {
      btn.onclick = () => {
        const i = parseInt(btn.dataset.idx, 10);
        workingPerms.splice(i, 1);
        renderModalList();
      };
    });
  }

  presetsEl.innerHTML = SUB_PERM_PRESETS.map((p, idx) => `
    <button type="button" class="preset-perm-chip-btn" data-idx="${idx}">
      <i class="fa-solid ${p.icon}"></i>
      <span>+ ${escapeHtml(p.label)}</span>
    </button>
  `).join('');

  presetsEl.querySelectorAll('.preset-perm-chip-btn').forEach(btn => {
    btn.onclick = async () => {
      const preset = SUB_PERM_PRESETS[parseInt(btn.dataset.idx, 10)];
      if (!preset) return;
      const key = `${prefix}_${preset.suffix}`;
      if (workingPerms.some(item => item.key === key || item.label === preset.label)) {
        await showSystemDialog({
          title: 'สิทธิ์ซ้ำ',
          message: `สิทธิ์ "${preset.label}" มีอยู่ในบริการนี้แล้วครับ`,
          type: 'warning'
        });
        return;
      }
      workingPerms.push({
        key,
        label: preset.label,
        icon: preset.icon,
        desc: preset.desc,
        defaultAllowed: preset.defaultAllowed
      });
      renderModalList();
    };
  });

  const handleModalQuickAdd = () => {
    const label = customInput.value.trim();
    if (!label) {
      customInput.focus();
      return;
    }
    workingPerms.push({
      key: `${prefix}_perm_${workingPerms.length + 1}_${Date.now().toString(36).slice(-3)}`,
      label,
      icon: 'fa-key',
      desc: '',
      defaultAllowed: true
    });
    customInput.value = '';
    renderModalList();
    customInput.focus();
  };

  addCustomBtn.onclick = handleModalQuickAdd;
  customInput.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleModalQuickAdd();
    }
  };

  customInput.value = '';
  renderModalList();
  modal.style.display = 'flex';
  setTimeout(() => customInput.focus(), 100);

  const closeModal = () => { modal.style.display = 'none'; };
  cancelBtn.onclick = closeModal;
  closeBtn.onclick = closeModal;

  saveBtn.onclick = async () => {
    if (globalLoader) globalLoader.classList.add('active');
    try {
      await updateDoc(doc(db, "services", serviceItem.id), {
        subPermissions: workingPerms,
        updatedAt: serverTimestamp()
      });
      modal.style.display = 'none';
      await showSystemDialog({
        title: 'บันทึกสำเร็จ',
        message: 'อัปเดตสิทธิ์ย่อยของบริการเรียบร้อยแล้ว',
        type: 'success'
      });
    } catch (err) {
      await showSystemDialog({
        title: 'เกิดข้อผิดพลาด',
        message: 'ไม่สามารถบันทึกสิทธิ์ย่อยได้: ' + err.message,
        type: 'danger'
      });
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  };
}

function setupUserInfo() {
  const inspectorName = localStorage.getItem('inspectorName');
  if (adminUserName) {
    adminUserName.textContent = inspectorName ? `${inspectorName} (กดเพื่อออก)` : `ผู้ดูแลระบบ (กดเพื่อออก)`;
  }
}

function initTheme() {
  const savedTheme = localStorage.getItem('appTheme') || 'dark';
  if (savedTheme === 'dark') document.body.classList.add('dark-mode');
  const savedColor = localStorage.getItem('appPrimaryColor') || '#319795';
  document.documentElement.style.setProperty('--primary-color', savedColor);
}

function renderColorPresets() {
  if (!presetColorsContainer) return;
  let html = '';
  colorPresets.forEach((p, idx) => {
    html += `
      <button type="button" class="preset-color-btn" data-idx="${idx}" style="
        background: linear-gradient(135deg, ${p.g1} 0%, ${p.g2} 100%);
        border: 1px solid rgba(255,255,255,0.2);
        color: ${p.iconColor};
        padding: 4px 10px;
        border-radius: 8px;
        cursor: pointer;
        font-size: 0.78rem;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-family: 'Kanit', sans-serif;
      ">
        <span style="width: 10px; height: 10px; border-radius: 50%; background: ${p.iconColor};"></span>
        ${escapeHtml(p.name)}
      </button>
    `;
  });
  presetColorsContainer.innerHTML = html;
  presetColorsContainer.querySelectorAll('.preset-color-btn').forEach(btn => {
    btn.onclick = () => {
      const idx = parseInt(btn.dataset.idx, 10);
      const p = colorPresets[idx];
      if (p) {
        setColorPairValue('iconColorInput', 'iconColorHexInput', p.iconColor);
        setColorPairValue('gradColor1Input', 'gradColor1HexInput', p.g1);
        setColorPairValue('gradColor2Input', 'gradColor2HexInput', p.g2);
        setColorPairValue('btnColorInput', 'btnColorHexInput', p.btnColor);
        updateSelectedIcon(selectedIconClass);
      }
    };
  });
}

function renderIconGrid(filterText = '') {
  if (!iconGridContainer) return;
  const filtered = availableIcons.filter(icon => icon.toLowerCase().includes(filterText.toLowerCase()));
  if (filtered.length === 0) {
    iconGridContainer.innerHTML = '<span style="font-size: 0.8rem; color: #a0aec0; grid-column: 1/-1; text-align: center; padding: 12px;">ไม่พบไอคอนที่ค้นหา</span>';
    return;
  }
  const iconColor = iconColorInput ? iconColorInput.value : '#2ecc71';
  const g1 = gradColor1Input ? gradColor1Input.value : '#0d3324';
  const g2 = gradColor2Input ? gradColor2Input.value : '#0d202d';

  let html = '';
  filtered.forEach(iconName => {
    const isSelected = selectedIconClass === iconName;
    html += `
      <button type="button" class="icon-grid-btn ${isSelected ? 'active' : ''}" data-icon="${iconName}" title="${iconName}" style="
        width: 44px; height: 44px; border-radius: 12px; border: 1.5px solid ${isSelected ? '#38bdf8' : 'rgba(255,255,255,0.1)'};
        background: linear-gradient(135deg, ${g1} 0%, ${g2} 100%); color: ${iconColor}; font-size: 1.15rem;
        display: flex; align-items: center; justify-content: center; cursor: pointer;
        box-shadow: ${isSelected ? '0 0 10px rgba(56, 189, 248, 0.45)' : 'none'};
      ">
        <i class="fa-solid ${iconName}"></i>
      </button>
    `;
  });
  iconGridContainer.innerHTML = html;
  iconGridContainer.querySelectorAll('.icon-grid-btn').forEach(btn => {
    btn.onclick = () => updateSelectedIcon(btn.getAttribute('data-icon'));
  });
}

function updateSelectedIcon(iconName) {
  selectedIconClass = iconName.startsWith('fa-') ? iconName : 'fa-' + iconName;
  if (selectedIconDisplay) selectedIconDisplay.className = `fa-solid ${selectedIconClass}`;
  if (selectedIconNameText) selectedIconNameText.textContent = `(${selectedIconClass}) • มีให้เลือก ${availableIcons.length} ไอคอน`;

  const iconColor = iconColorInput ? iconColorInput.value : '#2ecc71';
  const g1 = gradColor1Input ? gradColor1Input.value : '#0d3324';
  const g2 = gradColor2Input ? gradColor2Input.value : '#0d202d';

  if (selectedIconDisplay) selectedIconDisplay.style.color = iconColor;
  if (selectedIconDisplayBox) {
    selectedIconDisplayBox.style.background = `linear-gradient(135deg, ${g1} 0%, ${g2} 100%)`;
  }
  renderIconGrid(searchIconInput ? searchIconInput.value : '');
}

function setupIconSearchAndColor() {
  if (searchIconInput) searchIconInput.oninput = (e) => renderIconGrid(e.target.value.trim());
  if (customIconClassInput) {
    customIconClassInput.oninput = (e) => {
      const val = e.target.value.trim();
      if (val) updateSelectedIcon(val);
    };
  }

  bindColorAndHexPair(iconColorInput, document.getElementById('iconColorHexInput'), () => updateSelectedIcon(selectedIconClass));
  bindColorAndHexPair(gradColor1Input, document.getElementById('gradColor1HexInput'), () => updateSelectedIcon(selectedIconClass));
  bindColorAndHexPair(gradColor2Input, document.getElementById('gradColor2HexInput'), () => updateSelectedIcon(selectedIconClass));
  bindColorAndHexPair(btnColorInput, document.getElementById('btnColorHexInput'));
}

function listenToServicesRealtime() {
  if (!adminWebLinksList) return;
  if (unsubscribeServicesListener) {
    unsubscribeServicesListener();
  }

  unsubscribeServicesListener = onSnapshot(collection(db, "services"), (snapshot) => {
    loadedServicesCache = [];
    snapshot.forEach(docSnap => {
      loadedServicesCache.push({ id: docSnap.id, ...docSnap.data() });
    });

    loadedServicesCache.sort((a, b) => (a.order || 99) - (b.order || 99));

    if ((!editingDocId || !editingDocId.value) && serviceOrderInput) {
      serviceOrderInput.value = loadedServicesCache.length + 1;
    }

    renderAdminServices(loadedServicesCache);
  }, (err) => {
    console.error("Services realtime listen error:", err);
    adminWebLinksList.innerHTML = `
      <div style="text-align: center; color: #e53e3e; padding: 15px;">
        <i class="fa-solid fa-triangle-exclamation"></i> เกิดข้อผิดพลาดในการโหลดข้อมูลบริการ<br>
        <small style="color: #a0aec0;">รายละเอียด: ${err.message}</small>
      </div>`;
  });
}

function renderAdminServices(servicesList) {
  if (!adminWebLinksList) return;
  if (!servicesList || servicesList.length === 0) {
    adminWebLinksList.innerHTML = '<p class="weblink-empty-text">ยังไม่มีรายการบริการในระบบ</p>';
    return;
  }

  let html = `
    <div style="font-size: 0.8rem; color: var(--text-muted, #94a3b8); margin-bottom: 6px; display: flex; align-items: center; gap: 6px;">
      <i class="fa-solid fa-grip-vertical" style="color: #38bdf8;"></i>
      <span>ลากที่แถบรายการขึ้นหรือลง เพื่อจัดลำดับ หรือกดสลับเปิด/ปิดค่าเริ่มต้น และเพิ่มสิทธิ์ย่อยบนการ์ดได้ทันที</span>
    </div>
  `;

  servicesList.forEach((item, index) => {
    const id = item.id;
    const color = item.iconColor || '#f1c40f';
    const bgColor = item.bgColor || 'linear-gradient(135deg, #3a2e05 0%, #1c1906 100%)';
    const order = index + 1;
    const isFirst = index === 0;
    const isLast = index === servicesList.length - 1;
    const isAdminOnly = item.requiredRole === 'admin';
    const isDefaultAllowed = item.defaultAllowed !== false;
    const subPerms = Array.isArray(item.subPermissions) ? item.subPermissions : [];

    const roleBadge = isAdminOnly
      ? '<span style="background: rgba(229, 62, 62, 0.2); color: #fc8181; font-size: 0.72rem; padding: 2px 8px; border-radius: 4px;">👑 Admin Only</span>'
      : '<span style="background: rgba(241, 196, 15, 0.2); color: #f1c40f; font-size: 0.72rem; padding: 2px 8px; border-radius: 4px;">🔒 Member</span>';

    const defaultToggleHtml = isAdminOnly
      ? `<span title="บริการนี้กำหนดเฉพาะผู้ดูแลระบบ (Admin Only)" style="display: inline-flex; align-items: center; gap: 4px; font-size: 0.72rem; padding: 2px 8px; border-radius: 999px; background: rgba(148, 163, 184, 0.12); border: 1px solid rgba(148, 163, 184, 0.25); color: #94a3b8;">เฉพาะ Admin</span>`
      : `
        <label class="service-default-toggle-wrap" title="คลิกเพื่อสลับเปิดหรือปิดบริการนี้เป็นค่าเริ่มต้นสำหรับสมาชิกทั่วไปทุกคน" style="
          display: inline-flex; align-items: center; gap: 6px; cursor: pointer;
          padding: 2px 9px; border-radius: 999px; font-size: 0.72rem; font-weight: 500;
          border: 1px solid ${isDefaultAllowed ? 'rgba(46, 204, 113, 0.4)' : 'rgba(148, 163, 184, 0.28)'};
          background: ${isDefaultAllowed ? 'rgba(46, 204, 113, 0.14)' : 'rgba(148, 163, 184, 0.12)'};
          color: ${isDefaultAllowed ? '#2ecc71' : '#94a3b8'};
          transition: all 0.15s ease;
        ">
          <input type="checkbox" class="mini-switch btn-toggle-service-default" data-id="${id}" ${isDefaultAllowed ? 'checked' : ''}>
          <span>${isDefaultAllowed ? 'เปิดเป็นค่าเริ่มต้น' : 'ปิดเป็นค่าเริ่มต้น'}</span>
        </label>
      `;

    const subPermsTagsHtml = `
      <div style="display: flex; gap: 5px; flex-wrap: wrap; margin-top: 6px; align-items: center;">
        ${subPerms.map((sp, spIdx) => `
          <span title="${sp.defaultAllowed ? 'เปิดเป็นค่าเริ่มต้น' : 'ปิดเป็นค่าเริ่มต้น'}" style="display: inline-flex; align-items: center; gap: 4px; background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.3); color: #7dd3fc; font-size: 0.7rem; padding: 1px 7px; border-radius: 10px;">
            <i class="fa-solid ${escapeHtml(normalizeFaIcon(sp.icon, 'fa-key'))}" style="font-size: 0.65rem;"></i>
            <span>${escapeHtml(sp.label)}</span>
            <span style="font-size: 0.65rem; color: ${sp.defaultAllowed ? '#2ecc71' : '#94a3b8'};">(${sp.defaultAllowed ? 'เปิด' : 'ปิด'})</span>
            <button type="button" class="btn-tag-remove-perm" data-service-id="${id}" data-perm-idx="${spIdx}" title="ลบสิทธิ์ย่อยนี้">&times;</button>
          </span>
        `).join('')}
        <button type="button" class="btn-card-add-perm" data-service-id="${id}" title="เพิ่ม/จัดการสิทธิ์ย่อยของบริการนี้">
          <i class="fa-solid fa-plus"></i> เพิ่มสิทธิ์ย่อย
        </button>
      </div>
    `;

    html += `
      <div class="service-drag-item" data-id="${id}" draggable="true" style="
        display: flex; justify-content: space-between; align-items: center;
        background: rgba(0,0,0,0.25); padding: 12px 16px; border-radius: 10px;
        border: 1px solid rgba(255,255,255,0.08); cursor: grab;
        transition: transform 0.15s ease, background 0.15s ease, border-color 0.15s ease;
        user-select: none;
      ">
        <div style="display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; padding-right: 12px;">
          <span class="drag-handle" title="ลากเพื่อเปลี่ยนลำดับ" style="color: #94a3b8; font-size: 1.05rem; padding: 4px 2px; cursor: grab; touch-action: none;">
            <i class="fa-solid fa-grip-vertical"></i>
          </span>

          <div style="display: flex; flex-direction: column; gap: 3px; flex-shrink: 0;">
            <button type="button" class="btn-move-up" data-id="${id}" ${isFirst ? 'disabled' : ''} title="เลื่อนขึ้น" style="
              width: 24px; height: 20px; border-radius: 5px; border: 1px solid rgba(255,255,255,0.15);
              background: ${isFirst ? 'rgba(255,255,255,0.03)' : 'rgba(56, 189, 248, 0.16)'};
              color: ${isFirst ? '#4a5568' : '#38bdf8'}; cursor: ${isFirst ? 'not-allowed' : 'pointer'};
              display: flex; align-items: center; justify-content: center; font-size: 0.68rem; padding: 0;
            ">
              <i class="fa-solid fa-chevron-up"></i>
            </button>
            <button type="button" class="btn-move-down" data-id="${id}" ${isLast ? 'disabled' : ''} title="เลื่อนลง" style="
              width: 24px; height: 20px; border-radius: 5px; border: 1px solid rgba(255,255,255,0.15);
              background: ${isLast ? 'rgba(255,255,255,0.03)' : 'rgba(56, 189, 248, 0.16)'};
              color: ${isLast ? '#4a5568' : '#38bdf8'}; cursor: ${isLast ? 'not-allowed' : 'pointer'};
              display: flex; align-items: center; justify-content: center; font-size: 0.68rem; padding: 0;
            ">
              <i class="fa-solid fa-chevron-down"></i>
            </button>
          </div>

          <span class="service-order-badge" style="background: rgba(255,255,255,0.1); color: #f1c40f; font-weight: 600; font-size: 0.8rem; padding: 4px 8px; border-radius: 6px; min-width: 34px; text-align: center;">#${order}</span>
          <div style="width: 44px; height: 44px; border-radius: 12px; background: ${escapeHtml(bgColor)}; display: flex; align-items: center; justify-content: center; color: ${color}; font-size: 1.2rem; flex-shrink: 0;">
            <i class="fa-solid ${escapeHtml(item.icon || 'fa-user-shield')}"></i>
          </div>
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 2px; flex-wrap: wrap;">
              <strong style="color: var(--text-main, #e2e8f0); font-size: 0.95rem;">${escapeHtml(item.title)}</strong>
              ${roleBadge}
              ${defaultToggleHtml}
            </div>
            <span style="font-size: 0.82rem; color: #94a3b8; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
              ${escapeHtml(item.desc || item.url)}
            </span>
            ${subPermsTagsHtml}
          </div>
        </div>

        <div style="display: flex; gap: 6px; flex-shrink: 0; align-items: center;">
          <button type="button" class="btn-preview-weblink" data-id="${id}" title="ดูตัวอย่างหน้าต่างบริการ" style="background: rgba(46, 204, 113, 0.18); color: #2ecc71; border: 1px solid #2ecc71; padding: 6px 10px; border-radius: 6px; cursor: pointer;">
            <i class="fa-solid fa-eye"></i> พรีวิว
          </button>
          <button type="button" class="btn-edit-weblink" data-id="${id}" style="background: rgba(56, 189, 248, 0.2); color: #38bdf8; border: 1px solid #38bdf8; padding: 6px 12px; border-radius: 6px; cursor: pointer;">
            <i class="fa-solid fa-pen-to-square"></i> แก้ไข
          </button>
          <button type="button" class="btn-delete-weblink" data-id="${id}" data-title="${escapeHtml(item.title)}" style="background: rgba(229, 62, 62, 0.2); color: #e53e3e; border: 1px solid #e53e3e; padding: 6px 12px; border-radius: 6px; cursor: pointer;">
            <i class="fa-solid fa-trash"></i> ลบ
          </button>
        </div>
      </div>
    `;
  });

  adminWebLinksList.innerHTML = html;

  setupDragAndDropReordering();

  // สวิตช์เปิด/ปิดค่าเริ่มต้นของบริการหลักบนการ์ดโดยตรง
  adminWebLinksList.querySelectorAll('.service-default-toggle-wrap').forEach(wrap => {
    wrap.onclick = (e) => e.stopPropagation();
  });

  adminWebLinksList.querySelectorAll('.btn-toggle-service-default').forEach(cb => {
    cb.onchange = async (e) => {
      e.stopPropagation();
      const serviceId = cb.dataset.id;
      const nextState = cb.checked;
      cb.disabled = true;
      try {
        await updateDoc(doc(db, "services", serviceId), {
          defaultAllowed: nextState,
          updatedAt: serverTimestamp()
        });
      } catch (err) {
        cb.checked = !nextState;
        await showSystemDialog({
          title: 'เกิดข้อผิดพลาด',
          message: 'ไม่สามารถเปลี่ยนสถานะค่าเริ่มต้นของบริการได้: ' + err.message,
          type: 'danger'
        });
      } finally {
        cb.disabled = false;
      }
    };
  });

  // ปุ่ม + เพิ่มสิทธิ์ย่อย บนการ์ดโดยตรง
  adminWebLinksList.querySelectorAll('.btn-card-add-perm').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const targetItem = loadedServicesCache.find(s => s.id === btn.dataset.serviceId);
      if (targetItem) openQuickServicePermModal(targetItem);
    };
  });

  // ปุ่มลบสิทธิ์ย่อยบนป้ายแท็กโดยตรง
  adminWebLinksList.querySelectorAll('.btn-tag-remove-perm').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const targetItem = loadedServicesCache.find(s => s.id === btn.dataset.serviceId);
      const permIdx = parseInt(btn.dataset.permIdx, 10);
      if (!targetItem || !Array.isArray(targetItem.subPermissions)) return;

      const permName = targetItem.subPermissions[permIdx]?.label || 'สิทธิ์นี้';
      const isConfirmed = await showSystemDialog({
        title: 'ยืนยันการลบสิทธิ์ย่อย',
        message: `ต้องการลบสิทธิ์ย่อย "${permName}" ออกจาก "${targetItem.title}" ใช่หรือไม่?`,
        type: 'danger',
        isConfirm: true
      });
      if (!isConfirmed) return;

      const updatedSubs = targetItem.subPermissions.filter((_, idx) => idx !== permIdx);
      if (globalLoader) globalLoader.classList.add('active');
      try {
        await updateDoc(doc(db, "services", targetItem.id), {
          subPermissions: updatedSubs,
          updatedAt: serverTimestamp()
        });
      } catch (err) {
        await showSystemDialog({
          title: 'เกิดข้อผิดพลาด',
          message: 'ไม่สามารถลบสิทธิ์ย่อยได้: ' + err.message,
          type: 'danger'
        });
      } finally {
        if (globalLoader) globalLoader.classList.remove('active');
      }
    };
  });

  adminWebLinksList.querySelectorAll('.btn-move-up').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      await moveServiceOrder(btn.dataset.id, -1);
    };
  });

  adminWebLinksList.querySelectorAll('.btn-move-down').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      await moveServiceOrder(btn.dataset.id, 1);
    };
  });

  adminWebLinksList.querySelectorAll('.btn-preview-weblink').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const targetItem = loadedServicesCache.find(s => s.id === btn.dataset.id);
      if (targetItem) openServicePreviewModal(targetItem);
    };
  });

  adminWebLinksList.querySelectorAll('.btn-edit-weblink').forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const targetItem = loadedServicesCache.find(s => s.id === btn.dataset.id);
      if (targetItem) populateFormForEdit(targetItem);
    };
  });

  adminWebLinksList.querySelectorAll('.btn-delete-weblink').forEach(btn => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const isConfirmed = await showSystemDialog({
        title: 'ยืนยันการลบบริการ',
        message: `คุณต้องการลบบริการ "${btn.dataset.title}" ใช่หรือไม่?`,
        type: 'danger',
        isConfirm: true
      });
      if (isConfirmed) {
        if (globalLoader) globalLoader.classList.add('active');
        try {
          await deleteDoc(doc(db, "services", btn.dataset.id));
          if (editingDocId && editingDocId.value === btn.dataset.id) resetFormToCreateState();
          await showSystemDialog({
            title: 'ลบบริการสำเร็จ',
            message: `ลบบริการ "${btn.dataset.title}" ออกจากระบบเรียบร้อยแล้ว`,
            type: 'success'
          });
        } finally {
          if (globalLoader) globalLoader.classList.remove('active');
        }
      }
    };
  });
}

async function moveServiceOrder(docId, direction) {
  const idx = loadedServicesCache.findIndex(s => s.id === docId);
  if (idx === -1) return;

  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= loadedServicesCache.length) return;

  const reordered = [...loadedServicesCache];
  const [movedItem] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, movedItem);

  try {
    if (globalLoader) globalLoader.classList.add('active');
    const batch = writeBatch(db);
    reordered.forEach((item, index) => {
      const newOrder = index + 1;
      item.order = newOrder;
      batch.update(doc(db, "services", item.id), { order: newOrder });
    });
    await batch.commit();
  } catch (err) {
    console.error("Move service order error:", err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'ไม่สามารถเลื่อนลำดับได้: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

function setupDragAndDropReordering() {
  if (!adminWebLinksList) return;
  const items = [...adminWebLinksList.querySelectorAll('.service-drag-item')];
  let draggedItem = null;
  let initialOrderIds = items.map(el => el.dataset.id);
  let autoScrollInterval = null;

  const stopAutoScroll = () => {
    if (autoScrollInterval) {
      clearInterval(autoScrollInterval);
      autoScrollInterval = null;
    }
  };

  const handleEdgeAutoScroll = (clientY) => {
    const edgeThreshold = 110;
    const maxSpeed = 16;
    stopAutoScroll();

    if (clientY < edgeThreshold) {
      const intensity = Math.max(0.25, (edgeThreshold - clientY) / edgeThreshold);
      autoScrollInterval = setInterval(() => {
        window.scrollBy(0, -Math.ceil(maxSpeed * intensity));
      }, 16);
    } else if (window.innerHeight - clientY < edgeThreshold) {
      const intensity = Math.max(0.25, (edgeThreshold - (window.innerHeight - clientY)) / edgeThreshold);
      autoScrollInterval = setInterval(() => {
        window.scrollBy(0, Math.ceil(maxSpeed * intensity));
      }, 16);
    }
  };

  const updateLiveOrderBadges = () => {
    const currentItems = [...adminWebLinksList.querySelectorAll('.service-drag-item')];
    currentItems.forEach((el, idx) => {
      const badge = el.querySelector('.service-order-badge');
      if (badge) badge.textContent = `#${idx + 1}`;
    });
  };

  const repositionDraggedItemByY = (clientY) => {
    if (!draggedItem) return;
    const siblingItems = [...adminWebLinksList.querySelectorAll('.service-drag-item')].filter(el => el !== draggedItem);
    let inserted = false;

    for (const target of siblingItems) {
      const rect = target.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (clientY < midY) {
        adminWebLinksList.insertBefore(draggedItem, target);
        inserted = true;
        break;
      }
    }

    if (!inserted && siblingItems.length > 0) {
      adminWebLinksList.appendChild(draggedItem);
    }
    updateLiveOrderBadges();
  };

  const commitOrderToFirestore = async () => {
    stopAutoScroll();
    const currentItems = [...adminWebLinksList.querySelectorAll('.service-drag-item')];
    const newOrderIds = currentItems.map(el => el.dataset.id);

    const hasChanged = newOrderIds.some((id, idx) => id !== initialOrderIds[idx]);
    if (!hasChanged) return;

    initialOrderIds = [...newOrderIds];

    try {
      if (globalLoader) globalLoader.classList.add('active');
      const batch = writeBatch(db);

      newOrderIds.forEach((id, idx) => {
        const newOrder = idx + 1;
        const cached = loadedServicesCache.find(s => s.id === id);
        if (cached) cached.order = newOrder;
        batch.update(doc(db, "services", id), { order: newOrder });
      });

      await batch.commit();
    } catch (err) {
      console.error("Save drag order error:", err);
      await showSystemDialog({
        title: 'เกิดข้อผิดพลาด',
        message: 'ไม่สามารถบันทึกลำดับได้: ' + err.message,
        type: 'danger'
      });
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  };

  adminWebLinksList.ondragover = (e) => {
    e.preventDefault();
    if (!draggedItem) return;
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    handleEdgeAutoScroll(e.clientY);
    repositionDraggedItemByY(e.clientY);
  };

  adminWebLinksList.ondrop = (e) => {
    e.preventDefault();
    stopAutoScroll();
  };

  items.forEach(item => {
    item.addEventListener('dragstart', (e) => {
      if (e.target.closest('button') || e.target.closest('label') || e.target.closest('input')) {
        e.preventDefault();
        return;
      }
      draggedItem = item;
      initialOrderIds = [...adminWebLinksList.querySelectorAll('.service-drag-item')].map(el => el.dataset.id);
      setTimeout(() => {
        if (draggedItem) {
          draggedItem.style.opacity = '0.45';
          draggedItem.style.borderColor = '#38bdf8';
          draggedItem.style.background = 'rgba(56, 189, 248, 0.12)';
        }
      }, 0);
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', item.dataset.id);
      }
    });

    item.addEventListener('dragend', async () => {
      stopAutoScroll();
      if (!draggedItem) return;
      draggedItem.style.opacity = '1';
      draggedItem.style.borderColor = 'rgba(255,255,255,0.08)';
      draggedItem.style.background = 'rgba(0,0,0,0.25)';
      draggedItem = null;
      await commitOrderToFirestore();
    });

    const handle = item.querySelector('.drag-handle');
    if (handle) {
      handle.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        draggedItem = item;
        initialOrderIds = [...adminWebLinksList.querySelectorAll('.service-drag-item')].map(el => el.dataset.id);
        item.style.opacity = '0.5';
        item.style.borderColor = '#38bdf8';
        item.style.background = 'rgba(56, 189, 248, 0.12)';
      }, { passive: true });

      handle.addEventListener('touchmove', (e) => {
        if (!draggedItem || e.touches.length !== 1) return;
        e.preventDefault();
        const touch = e.touches[0];
        handleEdgeAutoScroll(touch.clientY);
        repositionDraggedItemByY(touch.clientY);
      }, { passive: false });

      handle.addEventListener('touchend', async () => {
        stopAutoScroll();
        if (!draggedItem) return;
        draggedItem.style.opacity = '1';
        draggedItem.style.borderColor = 'rgba(255,255,255,0.08)';
        draggedItem.style.background = 'rgba(0,0,0,0.25)';
        draggedItem = null;
        await commitOrderToFirestore();
      });
    }
  });
}

function populateFormForEdit(item) {
  if (!editingDocId) return;
  editingDocId.value = item.id;
  if (webLinkTitleInput) webLinkTitleInput.value = item.title || '';
  if (webLinkUrlInput) webLinkUrlInput.value = item.url || '';
  if (serviceDescInput) serviceDescInput.value = item.desc || '';
  if (serviceFeaturesInput) {
    serviceFeaturesInput.value = Array.isArray(item.features)
      ? item.features.join('\n')
      : (item.features || '');
  }
  if (requiredRoleInput) {
    requiredRoleInput.value = item.requiredRole === 'admin' ? 'admin' : 'user';
  }
  if (serviceDefaultAllowedInput) {
    serviceDefaultAllowedInput.checked = item.defaultAllowed !== false;
  }
  if (serviceKeyInput) serviceKeyInput.value = item.serviceKey || item.id || '';
  if (serviceOrderInput) serviceOrderInput.value = item.order || 1;

  setColorPairValue('iconColorInput', 'iconColorHexInput', item.iconColor || '#2ecc71');
  setColorPairValue('gradColor1Input', 'gradColor1HexInput', item.gradColor1 || '#0d3324');
  setColorPairValue('gradColor2Input', 'gradColor2HexInput', item.gradColor2 || '#0d202d');
  setColorPairValue('btnColorInput', 'btnColorHexInput', item.btnColor || '#2ecc71');

  clearSubPermissionsContainer();
  if (Array.isArray(item.subPermissions) && item.subPermissions.length > 0) {
    item.subPermissions.forEach(sp => addSubPermissionRow(sp));
  }

  updateSelectedIcon(item.icon || 'fa-user-shield');

  if (formTitleText) formTitleText.innerHTML = `<i class="fa-solid fa-pen-to-square"></i> แก้ไขบริการ: <span style="color:#fff;">${escapeHtml(item.title)}</span>`;
  if (cancelEditBtn) cancelEditBtn.style.display = 'inline-block';
  if (saveBtnIcon) saveBtnIcon.className = 'fa-solid fa-floppy-disk';
  if (saveBtnText) saveBtnText.textContent = 'บันทึกการแก้ไขบริการ';

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function resetFormToCreateState() {
  if (editingDocId) editingDocId.value = '';
  if (webLinkTitleInput) webLinkTitleInput.value = '';
  if (webLinkUrlInput) webLinkUrlInput.value = '';
  if (serviceDescInput) serviceDescInput.value = '';
  if (serviceFeaturesInput) serviceFeaturesInput.value = '';
  if (requiredRoleInput) requiredRoleInput.value = 'user';
  if (serviceDefaultAllowedInput) serviceDefaultAllowedInput.checked = true;
  if (serviceKeyInput) serviceKeyInput.value = '';
  if (serviceOrderInput) serviceOrderInput.value = loadedServicesCache.length + 1;

  setColorPairValue('iconColorInput', 'iconColorHexInput', '#2ecc71');
  setColorPairValue('gradColor1Input', 'gradColor1HexInput', '#0d3324');
  setColorPairValue('gradColor2Input', 'gradColor2HexInput', '#0d202d');
  setColorPairValue('btnColorInput', 'btnColorHexInput', localStorage.getItem('appPrimaryColor') || '#2ecc71');

  clearSubPermissionsContainer();
  updateSelectedIcon('fa-user-shield');

  if (formTitleText) formTitleText.innerHTML = `<i class="fa-solid fa-plus-circle"></i> เพิ่มบริการระบบใหม่ / ลิงก์เชื่อมโยง`;
  if (cancelEditBtn) cancelEditBtn.style.display = 'none';
  if (saveBtnIcon) saveBtnIcon.className = 'fa-solid fa-plus';
  if (saveBtnText) saveBtnText.textContent = 'เพิ่มบริการเข้าสู่ระบบ';
}

async function handleSaveService() {
  const docIdToSave = editingDocId ? editingDocId.value.trim() : '';
  const title = webLinkTitleInput ? webLinkTitleInput.value.trim() : '';
  let url = webLinkUrlInput ? webLinkUrlInput.value.trim() : '';
  const desc = serviceDescInput ? serviceDescInput.value.trim() : '';
  const rawFeatures = serviceFeaturesInput ? serviceFeaturesInput.value.trim() : '';
  const features = rawFeatures
    ? rawFeatures.split('\n').map(line => line.trim()).filter(Boolean)
    : [];
  const requiredRole = requiredRoleInput && requiredRoleInput.value === 'admin' ? 'admin' : 'user';
  const existingItem = docIdToSave ? loadedServicesCache.find(s => s.id === docIdToSave) : null;
  const defaultAllowed = serviceDefaultAllowedInput
    ? serviceDefaultAllowedInput.checked === true
    : (existingItem ? existingItem.defaultAllowed !== false : true);
  let serviceKey = serviceKeyInput ? serviceKeyInput.value.trim() : '';
  const orderNum = serviceOrderInput ? parseInt(serviceOrderInput.value, 10) || 1 : 1;

  const iconColor = iconColorInput ? iconColorInput.value : '#2ecc71';
  const g1 = gradColor1Input ? gradColor1Input.value : '#0d3324';
  const g2 = gradColor2Input ? gradColor2Input.value : '#0d202d';
  const btnColor = btnColorInput ? btnColorInput.value : '#2ecc71';
  const icon = selectedIconClass;

  if (!title || !url) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณากรอกทั้งชื่อบริการและ URL ลิงก์ก่อนบันทึกครับ',
      type: 'warning'
    });
    return;
  }

  const customDocId = docIdToSave ? docIdToSave : (serviceKey ? serviceKey : `service_${Date.now()}`);
  const subPermissions = collectSubPermissionsFromForm(serviceKey || customDocId);
  const bgColor = `linear-gradient(135deg, ${g1} 0%, ${g2} 100%)`;

  if (globalLoader) globalLoader.classList.add('active');

  try {
    await setDoc(doc(db, "services", customDocId), {
      title: title,
      desc: desc || 'ลิงก์เข้าสู่ระบบบริการประจำสถานศึกษา',
      features: features,
      url: url,
      icon: icon,
      iconColor: iconColor,
      bgColor: bgColor,
      gradColor1: g1,
      gradColor2: g2,
      btnText: 'เข้าสู่บริการ',
      btnColor: btnColor,
      serviceKey: serviceKey || 'custom',
      requiredRole: requiredRole,
      defaultAllowed: defaultAllowed,
      subPermissions: subPermissions,
      order: orderNum,
      isActive: true,
      updatedAt: serverTimestamp()
    }, { merge: true });

    resetFormToCreateState();
    await showSystemDialog({
      title: 'บันทึกสำเร็จ!',
      message: docIdToSave ? `แก้ไขบริการ "${title}" เรียบร้อยแล้ว!` : `เพิ่มบริการ "${title}" เรียบร้อยแล้ว!`,
      type: 'success'
    });
  } catch (err) {
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'เกิดข้อผิดพลาดในการบันทึกบริการ: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

function escapeHtml(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}