// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { 
  onAuthStateChanged, signOut 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { 
  collection, onSnapshot, doc, updateDoc, getDoc, getDocs, setDoc, arrayUnion, arrayRemove, serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// -------------------------------------------------------------
// 1. Firebase Initialization (ดึงจาก firebase-config.js ประจำโดเมน)
// -------------------------------------------------------------
const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

let currentUser = null;
let realAdminData = null;
let unsubscribeUserDoc = null;
let unsubscribeAnnouncements = null;
let missingDocTimer = null;

// ส่วนที่ 1: หมายเลขห้องที่ดูแล (เช่น 421)
let settingsAssignedRooms = [];
let hasNoAssignedRooms = false;
let allAvailableRooms = [];

// ส่วนที่ 2: ห้องเรียนที่อยู่หรือดูแล (เช่น HIT-2/1 จาก intern_class_rooms)
let settingsManagedClassRooms = [];
let initialLoadedClassRooms = [];
let allAvailableClassRooms = [];

let loadedServicesMap = {};

// ============================================================================
// 0. ระบบ Custom Popup Modal (ครอบคลุม 100% แทน alert() และ confirm() ทั้งหน้า)
// ============================================================================
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ensureIndexPopupStyle() {
  if (document.getElementById('indexCustomPopupStyle')) return;
  const style = document.createElement('style');
  style.id = 'indexCustomPopupStyle';
  style.textContent = `
    .index-custom-popup-overlay {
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
    .index-custom-popup-overlay.active {
      display: flex !important;
    }
    .index-custom-popup-card {
      background: #1a202c;
      color: #f7fafc;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 20px;
      width: 100%;
      max-width: 410px;
      padding: 26px 24px 22px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
      animation: indexPopupBounce 0.22s cubic-bezier(0.16, 1, 0.3, 1);
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    body:not(.dark-mode) .index-custom-popup-card {
      background: #ffffff;
      color: #1e293b;
      border-color: #cbd5e1;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.2);
    }
    @keyframes indexPopupBounce {
      from { opacity: 0; transform: scale(0.9) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .index-custom-popup-icon {
      width: 60px;
      height: 60px;
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.65rem;
      margin-bottom: 14px;
    }
    .index-custom-popup-icon.success {
      background: rgba(49, 151, 149, 0.16);
      color: var(--primary-color, #319795);
      border: 1px solid rgba(49, 151, 149, 0.4);
    }
    .index-custom-popup-icon.warning {
      background: rgba(245, 158, 11, 0.16);
      color: #f59e0b;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .index-custom-popup-icon.danger {
      background: rgba(239, 68, 68, 0.16);
      color: #fc8181;
      border: 1px solid rgba(239, 68, 68, 0.4);
    }
    .index-custom-popup-icon.info {
      background: rgba(56, 189, 248, 0.16);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.4);
    }
    .index-custom-popup-title {
      margin: 0 0 8px;
      font-size: 1.14rem;
      font-weight: 600;
    }
    .index-custom-popup-msg {
      margin: 0 0 20px;
      font-size: 0.92rem;
      color: #a0aec0;
      line-height: 1.55;
      white-space: pre-line;
      word-break: break-word;
    }
    body:not(.dark-mode) .index-custom-popup-msg {
      color: #64748b;
    }
    .index-custom-popup-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      width: 100%;
    }
    .index-popup-btn {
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
    .index-popup-btn.primary {
      background: var(--primary-color, #319795);
      color: #ffffff;
    }
    .index-popup-btn.primary:hover {
      filter: brightness(1.08);
      transform: translateY(-1px);
    }
    .index-popup-btn.danger {
      background: #ef4444;
      color: #ffffff;
    }
    .index-popup-btn.danger:hover {
      background: #dc2626;
      transform: translateY(-1px);
    }
    .index-popup-btn.outline {
      background: rgba(255, 255, 255, 0.06);
      color: inherit;
      border-color: rgba(148, 163, 184, 0.35);
    }
    body:not(.dark-mode) .index-popup-btn.outline {
      background: #f1f5f9;
      border-color: #cbd5e1;
    }
    .index-popup-btn.outline:hover {
      border-color: var(--primary-color, #319795);
    }
  `;
  document.head.appendChild(style);
}

function showIndexPopup({
  title = "แจ้งเตือน",
  message = "",
  type = "info",
  confirmText = "ตกลง",
  cancelText = "",
  dangerConfirm = false
}) {
  ensureIndexPopupStyle();
  return new Promise((resolve) => {
    let overlay = document.getElementById("indexCustomPopupOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "indexCustomPopupOverlay";
      overlay.className = "index-custom-popup-overlay";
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
      <div class="index-custom-popup-card" role="dialog" aria-modal="true">
        <div class="index-custom-popup-icon ${escapeHtml(type)}">
          <i class="fa-solid ${iconCls}"></i>
        </div>
        <h3 class="index-custom-popup-title">${escapeHtml(title)}</h3>
        <p class="index-custom-popup-msg">${escapeHtml(message)}</p>
        <div class="index-custom-popup-actions">
          ${
            cancelText
              ? `<button type="button" class="index-popup-btn outline" id="indexPopupCancelBtn">${escapeHtml(cancelText)}</button>`
              : ""
          }
          <button type="button" class="index-popup-btn ${dangerConfirm ? "danger" : "primary"}" id="indexPopupConfirmBtn">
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

    const confirmBtn = document.getElementById("indexPopupConfirmBtn");
    const cancelBtn = document.getElementById("indexPopupCancelBtn");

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
  return showIndexPopup({
    title,
    message: cleanMsg,
    type,
    confirmText: "ตกลง"
  });
}

function popupConfirm(message, title = "ยืนยันการดำเนินการ", confirmText = "ยืนยัน", dangerConfirm = false) {
  return showIndexPopup({
    title,
    message,
    type: dangerConfirm ? "danger" : "warning",
    confirmText,
    cancelText: "ยกเลิก",
    dangerConfirm
  });
}

// เผยแพร่ฟังก์ชันกลางให้ทุกสคริปต์ในหน้านี้เรียกใช้ป็อปอัพชุดเดียวกัน
window.showCustomPopup = showIndexPopup;
window.alert = (msg) => {
  popupAlert(msg, "แจ้งเตือน", "info");
};

function isImpersonatingMode() {
  return localStorage.getItem('isImpersonating') === 'true';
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

// ข้อมูลบริการตั้งต้นสำรอง (Fallback เผื่อกรณีเชื่อมต่อฐานข้อมูลไม่ได้)
const defaultServices = [
  {
    id: "inspection",
    serviceKey: "inspection",
    title: "รายงานการตรวจห้องเรียนประจำวัน",
    desc: "ระบบสำหรับครูและผู้ตรวจสอบ เข้าเดินตรวจสถานะห้องเรียน รายงานการล็อกประตู ปิดไฟ แอร์ และแนบรูปภาพถ่ายความเรียบร้อยประจำวัน",
    features: [
      "รายงานการปิดไฟ เครื่องปรับอากาศ และการล็อกประตู-หน้าต่าง",
      "แนบรูปภาพถ่ายหลักฐานความเรียบร้อยจริงจากกล้องมือถือ",
      "ส่งรายงานเข้าสู่ระบบฐานข้อมูล Cloud แบบเรียลไทม์",
      "รองรับการตรวจเช็กแยกตามห้องที่ได้รับมอบหมาย"
    ],
    url: "pages/inspection.html",
    icon: "fa-clipboard-check",
    iconColor: "#319795",
    bgColor: "linear-gradient(135deg, #0f3742 0%, #0d202d 100%)",
    btnText: "เข้าสู่หน้ารายงานตรวจ",
    btnColor: "#319795",
    requiredRole: "user",
    order: 1,
    isActive: true
  },
  {
    id: "readiness",
    serviceKey: "readiness",
    title: "แบบตรวจความพร้อม (A4)",
    desc: "แบบฟอร์มตรวจสอบความพร้อมอุปกรณ์ 12 รายการ และข้อเสนอแนะ จัดรูปแบบมาตรฐานสำหรับพิมพ์ลงกระดาษ A4 หน้าเดียวอย่างเป็นทางการ",
    features: [
      "ตรวจเช็กสถานะคอมพิวเตอร์ โปรเจกเตอร์ โต๊ะ เก้าอี้ และระบบไฟฟ้า",
      "บันทึกข้อเสนอแนะ รายการชำรุด เพื่อส่งเรื่องซ่อมบำรุง",
      "จัดรูปเล่มมาตรฐาน A4 หน้าเดียวอย่างเป็นระเบียบ",
      "ส่งออกเป็นไฟล์ PDF หรือสั่งพิมพ์ (Print) ออกมาเซ็นชื่อได้ทันที"
    ],
    url: "pages/readiness.html",
    icon: "fa-file-pen",
    iconColor: "#38bdf8",
    bgColor: "linear-gradient(135deg, #0f3742 0%, #0d202d 100%)",
    btnText: "พิมพ์แบบตรวจความพร้อม",
    btnColor: "#38bdf8",
    requiredRole: "user",
    order: 2,
    isActive: true
  },
  {
    id: "dashboard",
    serviceKey: "dashboard",
    title: "แดชบอร์ดผู้บริหาร",
    desc: "ภาพรวมสถิติความเรียบร้อยย้อนหลัง รายงานเปอร์เซ็นต์อุปกรณ์ที่ยังไม่ปิด และการตรวจเช็กรายห้องสำหรับผู้บริหาร",
    features: [
      "แสดงเปอร์เซ็นต์ความเรียบร้อยของการตรวจห้องเรียนรายวัน",
      "สรุปสถิติลืมปิดไฟ/แอร์ หรือลืมล็อกห้องแยกตามอาคาร/ชั้น",
      "ดูรายงานประวัติย้อนหลัง และภาพถ่ายการตรวจของครูรายบุคคล",
      "วิเคราะห์แนวโน้มเพื่อวางแผนประหยัดพลังงานในสถานศึกษา"
    ],
    url: "pages/dashboard.html",
    icon: "fa-chart-column",
    iconColor: "#63b3ed",
    bgColor: "linear-gradient(135deg, #3a2e05 0%, #1c1906 100%)",
    btnText: "ดูสถิติและภาพรวม",
    btnColor: "#63b3ed",
    requiredRole: "admin",
    order: 3,
    isActive: true
  }
];

function resolveServiceUrl(rawUrl) {
  if (!rawUrl || rawUrl === '#') return '#';
  const trimmed = String(rawUrl).trim();
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('pages/')
  ) {
    return trimmed;
  }
  return `pages/${trimmed}`;
}

function formatRoomDisplayName(name) {
  if (!name) return '';
  const clean = String(name).trim();
  return clean.startsWith('ห้อง') ? clean : `ห้อง ${clean}`;
}

function normalizeImageUrl(url) {
  if (!url) return '';
  const match = url.match(/id=([a-zA-Z0-9_-]+)/) || url.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w800`;
  }
  return url;
}

// -------------------------------------------------------------
// 2. DOM Initialization & Controller Logic
// -------------------------------------------------------------
document.addEventListener('DOMContentLoaded', () => {
  if (SCHOOL_INFO) {
    const schoolId = String(SCHOOL_INFO.id || "1");
    if (schoolId !== "1") {
      const displayLabel = (SCHOOL_INFO.shortName || SCHOOL_INFO.name || "").trim();
      if (displayLabel) {
        document.title = `ระบบบริหารจัดการงานแผนก ${displayLabel}`;
      }
    }
    const schoolNameDisplay = document.getElementById('schoolNameDisplay');
    if (schoolNameDisplay && SCHOOL_INFO.name) {
      schoolNameDisplay.textContent = `ระบบบริหารจัดการและตรวจความพร้อมห้องเรียน • ${SCHOOL_INFO.name}`;
    }
  }

  const settingsBtn = document.getElementById('settingsBtn');
  const settingsModal = document.getElementById('settingsModal');
  const closeSettingsModal = document.getElementById('closeSettingsModal');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const modalThemeToggleBtn = document.getElementById('modalThemeToggleBtn');
  const primaryColorPicker = document.getElementById('primaryColorPicker');
  const resetThemeBtn = document.getElementById('resetThemeBtn');
  const settingsUserRoleText = document.getElementById('settingsUserRoleText');

  const profileTitleSelect = document.getElementById('profileTitleSelect');
  const profileNameInput = document.getElementById('profileNameInput');
  const profileOwnClassInput = document.getElementById('profileOwnClassInput');
  const ownClassQuickContainer = document.getElementById('ownClassQuickContainer');
  const saveProfileNameBtn = document.getElementById('saveProfileNameBtn');
  const nameSettingContainer = document.getElementById('nameSettingContainer');

  const settingsRoomInput = document.getElementById('settingsRoomInput');
  const settingsAddRoomBtn = document.getElementById('settingsAddRoomBtn');
  const settingsRoomChips = document.getElementById('settingsRoomChips');
  const availableRoomChipsContainer = document.getElementById('availableRoomChipsContainer');
  const settingsClassRoomsContainer = document.getElementById('settingsClassRoomsContainer');

  const loginTriggerBtn = document.getElementById('loginTriggerBtn');
  const userStatusText = document.getElementById('userStatusText');
  const userStatusIcon = document.getElementById('userStatusIcon');
  const newsBoardContainer = document.getElementById('newsBoardContainer') || document.getElementById('newsList');
  const adminPortalCard = document.getElementById('adminPortalCard');

  const DEFAULT_PRIMARY_COLOR = '#319795';
  const titlePrefixes = ["นาย", "นางสาว", "นาง", "ดร.", "ผศ.", "รศ.", "ศ."];

  // หว่านข้อมูลตั้งต้นเข้า Firebase อัตโนมัติหากยังไม่มี Collection services
  async function autoSeedServicesToFirebase() {
    if (isImpersonatingMode()) return;
    try {
      const inspectDoc = await getDoc(doc(db, "services", "inspection"));
      if (!inspectDoc.exists()) {
        for (const item of defaultServices) {
          await setDoc(doc(db, "services", item.serviceKey || item.id), {
            ...item,
            createdAt: serverTimestamp()
          });
        }
      }
    } catch (e) {
      // กรณีผู้เยี่ยมชมยังไม่มีสิทธิ์เขียน ให้ข้ามไปใช้ defaultServices อัตโนมัติ
    }
  }

  autoSeedServicesToFirebase();

  // ดึงบริการจาก Firestore แบบเรียลไทม์
  function listenToFirestoreServices() {
    const container = document.getElementById('dynamicServicesContainer');
    if (!container) return;

    onSnapshot(collection(db, "services"), (snapshot) => {
      loadedServicesMap = {};

      if (snapshot.empty) {
        defaultServices.forEach(s => loadedServicesMap[s.id || s.serviceKey] = s);
        renderServicesFromArray(defaultServices, container);
        return;
      }

      let servicesList = [];
      snapshot.forEach((docSnap) => {
        const s = docSnap.data();
        if (s.isActive !== false) {
          const item = { id: docSnap.id, ...s };
          servicesList.push(item);
          loadedServicesMap[docSnap.id] = item;
          if (s.serviceKey) loadedServicesMap[s.serviceKey] = item;
        }
      });

      if (servicesList.length === 0) {
        defaultServices.forEach(s => loadedServicesMap[s.id || s.serviceKey] = s);
        renderServicesFromArray(defaultServices, container);
        return;
      }

      servicesList.sort((a, b) => (a.order || 99) - (b.order || 99));
      renderServicesFromArray(servicesList, container);

    }, (err) => {
      console.warn("Firestore Read Warning, Rendering Default Services:", err);
      defaultServices.forEach(s => loadedServicesMap[s.id || s.serviceKey] = s);
      renderServicesFromArray(defaultServices, container);
    });
  }

  // เรนเดอร์การ์ดบริการทั้งหมดลง Portal Home
  function renderServicesFromArray(list, container) {
    let html = '';
    list.forEach(s => {
      const serviceKey = s.serviceKey || s.id;
      const finalUrl = resolveServiceUrl(s.url);
      const isExternal = finalUrl.startsWith('http://') || finalUrl.startsWith('https://');
      const targetAttr = isExternal ? 'target="_blank" rel="noopener noreferrer"' : '';
      const actionColor = s.btnColor ? escapeHtml(s.btnColor) : 'var(--primary-color, #319795)';

      html += `
        <a href="${escapeHtml(finalUrl)}" ${targetAttr} class="portal-card service-card" data-service="${escapeHtml(serviceKey)}" data-id="${escapeHtml(s.id)}">
          <div>
            <div class="card-icon-wrapper" style="width: 48px; height: 48px; border-radius: 12px; background: ${escapeHtml(s.bgColor || 'linear-gradient(135deg, #3a2e05 0%, #1c1906 100%)')}; color: ${escapeHtml(s.iconColor || '#f1c40f')}; display: flex; align-items: center; justify-content: center; font-size: 1.3rem; border: 1px solid rgba(255,255,255,0.1);">
              <i class="fa-solid ${escapeHtml(s.icon || 'fa-cubes')}"></i>
            </div>
            <div class="card-title">${escapeHtml(s.title)}</div>
            <div class="card-desc">${escapeHtml(s.desc)}</div>
          </div>
          <div class="card-action" style="color: ${actionColor};">
            <span>${escapeHtml(s.btnText || 'เข้าสู่บริการ')}</span>
            <i class="fa-solid fa-arrow-right"></i>
          </div>
        </a>
      `;
    });

    container.innerHTML = html;
    setupServiceCardProtection();
    updateServiceCardsVisualState();
  }

  // แสดงป้ายกำกับบนการ์ดบริการในโหมดสวมสิทธิ์ให้เห็นทันทีว่าบริการไหนเข้าได้/ไม่ได้
  function updateServiceCardsVisualState() {
    const userRole = localStorage.getItem('userRole') || 'guest';
    const isApproved = localStorage.getItem('isApproved') === 'true';
    const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
    const rawAllowed = localStorage.getItem('allowedServices');
    let allowedServices = null;
    try {
      if (rawAllowed !== null) allowedServices = JSON.parse(rawAllowed);
    } catch {}

    document.querySelectorAll('#dynamicServicesContainer .service-card').forEach(card => {
      const cardId = card.dataset.id || card.dataset.service;
      const serviceKey = card.dataset.service || cardId;
      const serviceData = loadedServicesMap[cardId] || {};
      const requiredRole = serviceData.requiredRole || 'public';

      const canAccess = checkUserServiceAccess(requiredRole, serviceKey, userRole, isApproved, isInspectorLoggedIn, allowedServices, cardId);

      const oldBadge = card.querySelector('.impersonate-access-badge');
      if (oldBadge) oldBadge.remove();

      if (isImpersonatingMode()) {
        card.style.opacity = canAccess ? '1' : '0.52';
        const badge = document.createElement('div');
        badge.className = 'impersonate-access-badge';
        badge.style.cssText = canAccess
          ? 'margin-top: 10px; font-size: 0.75rem; color: #48bb78; background: rgba(72,187,120,0.12); border: 1px solid rgba(72,187,120,0.3); padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px;'
          : 'margin-top: 10px; font-size: 0.75rem; color: #fc8181; background: rgba(245,101,101,0.12); border: 1px solid rgba(245,101,101,0.3); padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 5px;';
        badge.innerHTML = canAccess
          ? '<i class="fa-solid fa-circle-check"></i> ผู้ใช้นี้เข้าใช้งานได้ (ดูอย่างเดียว)'
          : '<i class="fa-solid fa-lock"></i> ผู้ใช้นี้ไม่มีสิทธิ์เข้าบริการนี้';
        card.appendChild(badge);
      } else {
        card.style.opacity = '1';
      }
    });
  }

  function checkUserServiceAccess(requiredRole, serviceKey, userRole, isApproved, isInspectorLoggedIn, allowedServices, cardId = '') {
    if (userRole === 'admin' && isInspectorLoggedIn) return true;
    if (requiredRole === 'public') return true;

    // ตรวจสอบสิทธิ์เฉพาะบุคคลที่แอดมินเปิดอนุญาตไว้ใน allowedServices ก่อนเสมอ
    if (isInspectorLoggedIn && isApproved && Array.isArray(allowedServices)) {
      if (allowedServices.includes(serviceKey) || (cardId && allowedServices.includes(cardId))) {
        return true;
      }
      return false;
    }

    if (requiredRole === 'admin') return false;

    if (requiredRole === 'user') {
      return isInspectorLoggedIn && isApproved;
    }
    return false;
  }

  listenToFirestoreServices();

  // ผูกอีเวนต์ตรวจเช็กสิทธิ์คลิกการ์ด
  function setupServiceCardProtection() {
    const serviceCards = document.querySelectorAll('.service-card');
    serviceCards.forEach(card => {
      card.removeEventListener('click', handleCardClick);
      card.addEventListener('click', handleCardClick);
    });
  }

  function handleCardClick(e) {
    const userRole = localStorage.getItem('userRole') || 'guest';
    const isApproved = localStorage.getItem('isApproved') === 'true';
    const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';

    let allowedServices = null;
    try {
      const rawAllowed = localStorage.getItem('allowedServices');
      if (rawAllowed !== null) allowedServices = JSON.parse(rawAllowed);
    } catch {}

    const cardId = e.currentTarget.dataset.id || e.currentTarget.dataset.service;
    const serviceKey = e.currentTarget.dataset.service || cardId;
    const serviceData = loadedServicesMap[cardId] || {};
    const requiredRole = serviceData.requiredRole || 'public';

    const canAccess = checkUserServiceAccess(requiredRole, serviceKey, userRole, isApproved, isInspectorLoggedIn, allowedServices, cardId);

    if (!canAccess) {
      e.preventDefault();
      showAccessDeniedModal(serviceData, isImpersonatingMode(), isInspectorLoggedIn);
    }
  }

  // 📌 แสดง Pop-up Modal เด้งเตือนเมื่อสิทธิ์ไม่ถึง
  function showAccessDeniedModal(serviceData, isViewAs = false, isLoggedIn = false) {
    const existing = document.getElementById('accessDeniedModal');
    if (existing) existing.remove();

    const title = serviceData.title || "บริการสำหรับสมาชิก";
    const icon = serviceData.icon || "fa-lock";
    const iconColor = serviceData.iconColor || "#f1c40f";
    const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งานนี้';

    let featuresArr = [];
    if (Array.isArray(serviceData.features) && serviceData.features.length > 0) {
      featuresArr = serviceData.features;
    } else if (typeof serviceData.features === 'string' && serviceData.features.trim() !== '') {
      featuresArr = serviceData.features.split('\n').map(f => f.trim()).filter(Boolean);
    } else {
      featuresArr = ["เข้าสู่ระบบฐานข้อมูลเรียลไทม์", "บันทึกข้อมูลการตรวจประจำวัน"];
    }

    const featuresHtml = featuresArr.map(f => `<li>${escapeHtml(f)}</li>`).join('');
    let alertMsg = '';
    if (isViewAs) {
      alertMsg = `<strong>ไม่มีสิทธิ์เข้าถึงบริการนี้:</strong> บัญชีของ <u>${escapeHtml(targetName)}</u> ไม่ได้เปิดสิทธิ์ให้เข้าใช้งานหน้านี้`;
    } else if (isLoggedIn) {
      alertMsg = `<strong>ไม่มีสิทธิ์เข้าถึงบริการนี้:</strong> บัญชีของ <u>${escapeHtml(targetName)}</u> ยังไม่ได้รับการเปิดสิทธิ์ให้เข้าใช้งานระบบนี้ กรุณาติดต่อผู้ดูแลระบบ`;
    } else {
      alertMsg = `<strong>เฉพาะผู้ได้รับการอนุมัติสิทธิ์:</strong> คุณกำลังเข้าใช้งานในฐานะผู้เยี่ยมชม จึงไม่สามารถเข้าสู่หน้าระบบจริงได้`;
    }

    const actionButtonHtml = (isViewAs || isLoggedIn)
      ? `<button id="closeDeniedBtn" class="btn btn-primary" style="font-size: 0.9rem;">รับทราบ</button>`
      : `<button id="closeDeniedBtn" class="btn btn-secondary" style="font-size: 0.9rem;">ปิดหน้านี้</button>
         <a href="pages/login.html" class="btn btn-primary" style="text-decoration: none; display: inline-flex; align-items: center; gap: 6px; font-size: 0.9rem;">
           <i class="fa-solid fa-right-to-bracket"></i> เข้าสู่ระบบ / สมัครสมาชิก
         </a>`;

    const modalHtml = `
      <div class="modal-overlay active" id="accessDeniedModal" style="display: flex;">
        <div class="modal-card" style="max-width: 480px; width: 92%;">

          <div class="modal-header">
            <h2>
              <i class="fa-solid fa-lock" style="color: #f1c40f;"></i> ข้อมูลสิทธิ์การเข้าใช้งาน
            </h2>
            <button id="closeDeniedXBtn" class="modal-close-btn" aria-label="ปิดหน้าต่าง">&times;</button>
          </div>

          <div style="background: rgba(241,196,15,0.12); border: 1px solid rgba(241,196,15,0.35); border-radius: 10px; padding: 12px; margin-bottom: 14px; display: flex; gap: 10px; align-items: flex-start;">
            <i class="fa-solid fa-shield-halved" style="color: #eab308; font-size: 1.2rem; margin-top: 2px;"></i>
            <div style="font-size: 0.85rem; color: #eab308; line-height: 1.45;">
              ${alertMsg}
            </div>
          </div>

          <div style="background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 12px; padding: 16px; margin-bottom: 16px;">
            <h4 style="margin: 0 0 8px 0; color: var(--primary-color); display: flex; align-items: center; gap: 6px; font-size: 0.98rem;">
              <i class="fa-solid ${escapeHtml(icon)}" style="color: ${escapeHtml(iconColor)};"></i> ${escapeHtml(title)}
            </h4>
            <div style="font-size: 0.84rem; color: var(--nav-icon);">
              <div style="margin-bottom: 4px; font-weight: 500; color: var(--modal-text);">ฟีเจอร์หลักในหน้านี้:</div>
              <ul style="margin: 0; padding-left: 18px; line-height: 1.6;">
                ${featuresHtml}
              </ul>
            </div>
          </div>

          <div class="modal-footer" style="justify-content: flex-end; margin-top: 0; padding-top: 12px;">
            ${actionButtonHtml}
          </div>

        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHtml);

    const modalEl = document.getElementById('accessDeniedModal');
    const closeFunc = () => modalEl.remove();

    document.getElementById('closeDeniedXBtn').onclick = closeFunc;
    document.getElementById('closeDeniedBtn').onclick = closeFunc;
    modalEl.onclick = (e) => { if (e.target === modalEl) closeFunc(); };
  }

  // -------------------------------------------------------------
  // 3A. Own Class Management ("ชั้นเรียนของตัวเอง")
  // -------------------------------------------------------------
  function renderOwnClassQuickButtons() {
    if (!ownClassQuickContainer) return;

    const readOnly = isImpersonatingMode();
    const currentOwnClass = (profileOwnClassInput?.value || '').trim();
    const isNoneSelected = !currentOwnClass;

    const noneBtnHtml = `
      <button type="button" id="noOwnClassQuickBtn" ${readOnly ? 'disabled' : ''} style="
        padding: 5px 12px;
        border-radius: 20px;
        font-size: 0.8rem;
        cursor: ${readOnly ? 'not-allowed' : 'pointer'};
        opacity: ${readOnly ? '0.65' : '1'};
        transition: all 0.2s;
        border: 1px solid ${isNoneSelected ? 'var(--primary-color, #319795)' : 'var(--modal-border)'};
        background: ${isNoneSelected ? 'var(--primary-color, #319795)' : 'var(--modal-bg)'};
        color: ${isNoneSelected ? '#fff' : 'var(--modal-text)'};
        font-weight: ${isNoneSelected ? '600' : 'normal'};
        margin: 2px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      ">
        ${isNoneSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-ban"></i>'} ไม่มีชั้นเรียน / ไม่ระบุ
      </button>
    `;

    const classButtonsHtml = allAvailableClassRooms.map(cr => {
      const isSelected = currentOwnClass === cr.name;
      return `
        <button type="button" class="quick-own-class-btn" data-own-class="${escapeHtml(cr.name)}" ${readOnly ? 'disabled' : ''} style="
          padding: 5px 12px;
          border-radius: 20px;
          font-size: 0.8rem;
          cursor: ${readOnly ? 'not-allowed' : 'pointer'};
          opacity: ${readOnly ? '0.65' : '1'};
          transition: all 0.2s;
          border: 1px solid ${isSelected ? 'var(--primary-color, #319795)' : 'var(--modal-border)'};
          background: ${isSelected ? 'var(--primary-color, #319795)' : 'var(--modal-bg)'};
          color: ${isSelected ? '#fff' : 'var(--modal-text)'};
          font-weight: ${isSelected ? '600' : 'normal'};
          margin: 2px;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        ">
          ${isSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-graduation-cap" style="opacity: 0.75;"></i>'}${escapeHtml(cr.name)}
        </button>
      `;
    }).join('');

    ownClassQuickContainer.innerHTML = noneBtnHtml + classButtonsHtml;

    if (!readOnly) {
      const noneBtn = document.getElementById('noOwnClassQuickBtn');
      if (noneBtn) {
        noneBtn.onclick = () => {
          if (blockImpersonationWrite("แก้ไขชั้นเรียนของตัวเอง")) return;
          if (profileOwnClassInput) profileOwnClassInput.value = '';
          renderOwnClassQuickButtons();
        };
      }

      ownClassQuickContainer.querySelectorAll('.quick-own-class-btn').forEach(btn => {
        btn.onclick = () => {
          if (blockImpersonationWrite("แก้ไขชั้นเรียนของตัวเอง")) return;
          const crName = btn.getAttribute('data-own-class') || '';
          if (profileOwnClassInput) {
            profileOwnClassInput.value = profileOwnClassInput.value.trim() === crName ? '' : crName;
          }
          renderOwnClassQuickButtons();
        };
      });
    }
  }

  if (profileOwnClassInput) {
    profileOwnClassInput.addEventListener('input', () => {
      renderOwnClassQuickButtons();
    });
  }

  // -------------------------------------------------------------
  // 3B. Room Management ("หมายเลขห้องที่ดูแล" เช่น 421)
  // -------------------------------------------------------------
  function renderSettingsRoomChips() {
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
      settingsRoomChips.innerHTML = settingsAssignedRooms.map((room, index) => `
        <div class="room-chip" style="background: var(--primary-color, #319795); color: #fff; padding: 5px 12px; border-radius: 20px; font-size: 0.82rem; display: inline-flex; align-items: center; gap: 6px; font-weight: 500; margin: 2px;">
          <span>${escapeHtml(formatRoomDisplayName(room))}</span>
          ${readOnly ? '' : `<i class="fa-solid fa-xmark remove-room-btn" data-index="${index}" style="cursor: pointer; color: #feebc8;"></i>`}
        </div>
      `).join('');

      if (!readOnly) {
        settingsRoomChips.querySelectorAll('.remove-room-btn').forEach(btn => {
          btn.onclick = (e) => {
            if (blockImpersonationWrite("ลบหมายเลขห้องที่ดูแล")) return;
            const index = parseInt(e.target.getAttribute('data-index'), 10);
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
    if (!availableRoomChipsContainer) return;

    const readOnly = isImpersonatingMode();
    const isNoRoomActive = hasNoAssignedRooms || settingsAssignedRooms.length === 0;

    let html = `
      <button type="button" id="noAssignedRoomsQuickBtn" ${readOnly ? 'disabled' : ''} style="
        padding: 5px 12px;
        border-radius: 20px;
        font-size: 0.8rem;
        cursor: ${readOnly ? 'not-allowed' : 'pointer'};
        opacity: ${readOnly ? '0.65' : '1'};
        transition: all 0.2s;
        border: 1px solid ${isNoRoomActive ? 'var(--primary-color, #319795)' : 'var(--modal-border)'};
        background: ${isNoRoomActive ? 'var(--primary-color, #319795)' : 'var(--modal-bg)'};
        color: ${isNoRoomActive ? '#fff' : 'var(--modal-text)'};
        font-weight: ${isNoRoomActive ? '600' : 'normal'};
        margin: 2px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      ">
        ${isNoRoomActive ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-ban"></i>'} ไม่มีหมายเลขห้อง
      </button>
    `;

    if (allAvailableRooms.length === 0) {
      html += '<span style="font-size: 0.78rem; color: var(--nav-icon); display: block; width: 100%; margin-top: 4px;">ยังไม่มีรายการหมายเลขห้องในระบบ สามารถพิมพ์เลขห้องด้านบนแล้วกดเพิ่มได้เลย</span>';
    } else {
      allAvailableRooms.forEach(roomNum => {
        const displayName = formatRoomDisplayName(roomNum);
        const isSelected = !isNoRoomActive && (settingsAssignedRooms.includes(roomNum) || settingsAssignedRooms.includes(displayName));

        html += `
          <button type="button" class="quick-room-btn ${isSelected ? 'selected' : ''}" data-room="${escapeHtml(roomNum)}" ${readOnly ? 'disabled' : ''} style="
            padding: 5px 12px;
            border-radius: 20px;
            font-size: 0.8rem;
            cursor: ${readOnly ? 'not-allowed' : 'pointer'};
            opacity: ${readOnly ? '0.65' : '1'};
            transition: all 0.2s;
            border: 1px solid ${isSelected ? 'var(--primary-color, #319795)' : 'var(--modal-border)'};
            background: ${isSelected ? 'var(--primary-color, #319795)' : 'var(--modal-bg)'};
            color: ${isSelected ? '#fff' : 'var(--modal-text)'};
            font-weight: ${isSelected ? '600' : 'normal'};
            margin: 2px;
          ">
            ${isSelected ? '<i class="fa-solid fa-check" style="margin-right: 3px;"></i>' : '+ '}${escapeHtml(displayName)}
          </button>
        `;
      });
    }

    availableRoomChipsContainer.innerHTML = html;

    if (!readOnly) {
      const noRoomBtn = document.getElementById('noAssignedRoomsQuickBtn');
      if (noRoomBtn) {
        noRoomBtn.onclick = () => {
          if (blockImpersonationWrite("แก้ไขหมายเลขห้องที่ดูแล")) return;
          hasNoAssignedRooms = true;
          settingsAssignedRooms = [];
          renderSettingsRoomChips();
        };
      }

      availableRoomChipsContainer.querySelectorAll('.quick-room-btn').forEach(btn => {
        btn.onclick = () => {
          if (blockImpersonationWrite("แก้ไขหมายเลขห้องที่ดูแล")) return;
          const roomNum = btn.getAttribute('data-room');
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
          rawRooms.forEach(r => {
            const rawName = typeof r === 'string' ? r : (r?.name || r?.roomName || '');
            const clean = String(rawName).replace(/^ห้อง\s*/g, '').trim();
            if (clean) collected.add(clean);
          });
        } else if (typeof rawRooms === 'object') {
          Object.entries(rawRooms).forEach(([key, r]) => {
            const rawName = typeof r === 'string' ? r : (r?.name || r?.roomName || key || '');
            const clean = String(rawName).replace(/^ห้อง\s*/g, '').trim();
            if (clean) collected.add(clean);
          });
        }
      }
    } catch (_) {}

    try {
      const roomsSnap = await getDocs(collection(db, "rooms"));
      roomsSnap.forEach(d => {
        const data = d.data() || {};
        const clean = String(data.name || data.roomName || d.id || '').replace(/^ห้อง\s*/g, '').trim();
        if (clean) collected.add(clean);
      });
    } catch (_) {}

    allAvailableRooms = Array.from(collected).sort((a, b) => {
      const numA = parseInt(a.match(/\d+/)?.[0] || '0', 10);
      const numB = parseInt(b.match(/\d+/)?.[0] || '0', 10);
      return numA !== numB ? numA - numB : a.localeCompare(b, 'th');
    });

    renderAvailableRoomQuickSelect();
  }

  async function addSettingsRoom() {
    if (blockImpersonationWrite("เพิ่มหมายเลขห้องที่ดูแล")) return;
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
    hasNoAssignedRooms = false;
    settingsAssignedRooms.push(roomVal);
    settingsRoomInput.value = '';
    renderSettingsRoomChips();
  }

  if (settingsAddRoomBtn) settingsAddRoomBtn.onclick = addSettingsRoom;
  if (settingsRoomInput) {
    settingsRoomInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addSettingsRoom();
      }
    };
  }

  // -------------------------------------------------------------
  // 3C. Managed Class Rooms ("ห้องเรียนที่อยู่หรือดูแล" เช่น HIT-2/1 จาก intern_class_rooms)
  // -------------------------------------------------------------
  function renderSettingsClassRoomsButtons() {
    if (!settingsClassRoomsContainer) return;

    const readOnly = isImpersonatingMode();
    const isNoClassRoomSelected = settingsManagedClassRooms.length === 0;

    const noClassRoomBtnHtml = `
      <button type="button" id="noManagedClassRoomQuickBtn" ${readOnly ? 'disabled' : ''} style="
        padding: 5px 12px;
        border-radius: 20px;
        font-size: 0.8rem;
        cursor: ${readOnly ? 'not-allowed' : 'pointer'};
        opacity: ${readOnly ? '0.65' : '1'};
        transition: all 0.2s;
        border: 1px solid ${isNoClassRoomSelected ? 'var(--primary-color, #319795)' : 'var(--modal-border)'};
        background: ${isNoClassRoomSelected ? 'var(--primary-color, #319795)' : 'var(--modal-bg)'};
        color: ${isNoClassRoomSelected ? '#fff' : 'var(--modal-text)'};
        font-weight: ${isNoClassRoomSelected ? '600' : 'normal'};
        margin: 2px;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      ">
        ${isNoClassRoomSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-ban"></i>'} ไม่มีห้องเรียนที่อยู่หรือดูแล
      </button>
    `;

    const classRoomButtonsHtml = allAvailableClassRooms.map(cr => {
      const isSelected = settingsManagedClassRooms.includes(cr.name);
      return `
        <button type="button" class="quick-classroom-btn" data-cr-name="${escapeHtml(cr.name)}" ${readOnly ? 'disabled' : ''} style="
          padding: 5px 12px;
          border-radius: 20px;
          font-size: 0.8rem;
          cursor: ${readOnly ? 'not-allowed' : 'pointer'};
          opacity: ${readOnly ? '0.65' : '1'};
          transition: all 0.2s;
          border: 1px solid ${isSelected ? 'var(--primary-color, #319795)' : 'var(--modal-border)'};
          background: ${isSelected ? 'var(--primary-color, #319795)' : 'var(--modal-bg)'};
          color: ${isSelected ? '#fff' : 'var(--modal-text)'};
          font-weight: ${isSelected ? '600' : 'normal'};
          margin: 2px;
          display: inline-flex;
          align-items: center;
          gap: 5px;
        ">
          ${isSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-door-open" style="opacity: 0.75;"></i>'}${escapeHtml(cr.name)}
        </button>
      `;
    }).join('');

    if (allAvailableClassRooms.length === 0 && settingsManagedClassRooms.length === 0) {
      settingsClassRoomsContainer.innerHTML = `${noClassRoomBtnHtml}<span style="font-size: 0.78rem; color: var(--nav-icon); align-self: center; margin-left: 4px;">(ยังไม่มีรายการห้องเรียนในระบบ)</span>`;
    } else {
      settingsClassRoomsContainer.innerHTML = noClassRoomBtnHtml + classRoomButtonsHtml;
    }

    if (!readOnly) {
      const noCrBtn = document.getElementById('noManagedClassRoomQuickBtn');
      if (noCrBtn) {
        noCrBtn.onclick = () => {
          if (blockImpersonationWrite("แก้ไขห้องเรียนที่อยู่หรือดูแล")) return;
          settingsManagedClassRooms = [];
          renderSettingsClassRoomsButtons();
        };
      }

      settingsClassRoomsContainer.querySelectorAll('.quick-classroom-btn').forEach(btn => {
        btn.onclick = () => {
          if (blockImpersonationWrite("แก้ไขห้องเรียนที่อยู่หรือดูแล")) return;
          const crName = btn.getAttribute('data-cr-name');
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
      internRoomsSnap.forEach(d => {
        const data = d.data() || {};
        const cleanName = String(data.name || data.roomName || '').trim();
        if (cleanName && !classRoomsMap.has(cleanName)) {
          classRoomsMap.set(cleanName, {
            id: d.id,
            name: cleanName,
            department: String(data.department || '').trim(),
            advisorUids: Array.isArray(data.advisorUids) ? data.advisorUids : []
          });
        }
      });
    } catch (err) {
      console.warn("Could not load intern_class_rooms:", err.message);
    }

    settingsManagedClassRooms.forEach(crName => {
      if (crName && !classRoomsMap.has(crName)) {
        classRoomsMap.set(crName, { id: '', name: crName, department: '', advisorUids: [] });
      }
    });

    allAvailableClassRooms = Array.from(classRoomsMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'th', { numeric: true })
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

  // -------------------------------------------------------------
  // 4. Firebase Authentication Listener (รองรับโหมดสวมสิทธิ์แบบ View-Only)
  // -------------------------------------------------------------
  function applyUserSnapshotToLocalState(userData) {
    const ownClassStr = String(userData.ownClass || userData.classRoom || '').trim();
    const roomArray = Array.isArray(userData.assignedRooms) ? userData.assignedRooms : [];
    const classRoomArray = Array.isArray(userData.managedClassRooms) ? userData.managedClassRooms : [];
    const isApprovedBool = userData.isApproved === true || userData.role === 'admin';

    localStorage.setItem('isInspectorLoggedIn', 'true');
    localStorage.setItem('inspectorName', userData.name || 'ผู้ตรวจสอบ');
    localStorage.setItem('userRole', userData.role || 'inspector');
    localStorage.setItem('isApproved', isApprovedBool ? 'true' : 'false');
    localStorage.setItem('ownClass', ownClassStr);
    localStorage.setItem('assignedRooms', JSON.stringify(roomArray));
    localStorage.setItem('managedClassRooms', JSON.stringify(classRoomArray));
    localStorage.setItem('userPermissions', JSON.stringify(userData.permissions || {}));
    if (Array.isArray(userData.allowedServices)) {
      localStorage.setItem('allowedServices', JSON.stringify(userData.allowedServices));
    } else {
      localStorage.removeItem('allowedServices');
    }

    settingsAssignedRooms = [...roomArray];
    hasNoAssignedRooms = roomArray.length === 0;
    settingsManagedClassRooms = [...classRoomArray];
    initialLoadedClassRooms = [...classRoomArray];

    renderSettingsRoomChips();
    renderSettingsClassRoomsButtons();
    updateAuthStatusUI();
    updateServiceCardsVisualState();
    listenToAnnouncements();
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
          if (backup.ownClass !== undefined) localStorage.setItem('ownClass', String(backup.ownClass || ''));
          if (backup.assignedRooms !== undefined) {
            localStorage.setItem('assignedRooms', typeof backup.assignedRooms === 'string' ? backup.assignedRooms : JSON.stringify(backup.assignedRooms));
          }
          if (backup.managedClassRooms !== undefined) {
            localStorage.setItem('managedClassRooms', typeof backup.managedClassRooms === 'string' ? backup.managedClassRooms : JSON.stringify(backup.managedClassRooms));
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

    let adminProfile = realAdminData;
    if (!adminProfile && auth.currentUser) {
      try {
        const snap = await getDoc(doc(db, "users", auth.currentUser.uid));
        if (snap.exists()) adminProfile = snap.data();
      } catch (err) {}
    }

    if (adminProfile) {
      localStorage.setItem('inspectorName', adminProfile.name || 'ผู้ดูแลระบบ');
      localStorage.setItem('userRole', adminProfile.role || 'admin');
      localStorage.setItem('isApproved', 'true');
      localStorage.setItem('ownClass', String(adminProfile.ownClass || adminProfile.classRoom || '').trim());
      localStorage.setItem('assignedRooms', JSON.stringify(Array.isArray(adminProfile.assignedRooms) ? adminProfile.assignedRooms : []));
      localStorage.setItem('managedClassRooms', JSON.stringify(Array.isArray(adminProfile.managedClassRooms) ? adminProfile.managedClassRooms : []));
      localStorage.setItem('userPermissions', JSON.stringify(adminProfile.permissions || {}));
      if (Array.isArray(adminProfile.allowedServices)) {
        localStorage.setItem('allowedServices', JSON.stringify(adminProfile.allowedServices));
      } else {
        localStorage.removeItem('allowedServices');
      }
    } else {
      localStorage.setItem('userRole', 'admin');
      localStorage.setItem('isApproved', 'true');
    }

    localStorage.setItem('isInspectorLoggedIn', 'true');
    localStorage.removeItem('isImpersonating');
    localStorage.removeItem('impersonatedUserId');
    localStorage.removeItem('adminBackupSession');

    window.location.href = 'pages/admin.html';
  }

  // สร้างและอัปเดตแถบแจ้งเตือนสีม่วงด้านบนสุดตามแบบมาตรฐานทุกหน้า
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
    banner.className = 'impersonation-banner';
    banner.style.cssText = `
      background: linear-gradient(90deg, #6b21a8 0%, #7e22ce 50%, #9333ea 100%);
      color: #ffffff;
      padding: 8px 20px;
      font-size: 0.9rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      position: sticky;
      top: 0;
      z-index: 1000;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
      width: 100%;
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

  onAuthStateChanged(auth, async (user) => {
    currentUser = user;

    if (missingDocTimer) {
      clearTimeout(missingDocTimer);
      missingDocTimer = null;
    }

    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }

    if (user) {
      localStorage.setItem('currentUserId', user.uid);

      if (isImpersonatingMode()) {
        try {
          const realAdminSnap = await getDoc(doc(db, "users", user.uid));
          if (!realAdminSnap.exists() || realAdminSnap.data().role !== 'admin') {
            realAdminData = null;
            localStorage.removeItem('isImpersonating');
            localStorage.removeItem('impersonatedUserId');
            localStorage.removeItem('adminBackupSession');
          } else {
            realAdminData = realAdminSnap.data();
            const targetUid = localStorage.getItem('impersonatedUserId');
            if (targetUid) {
              unsubscribeUserDoc = onSnapshot(doc(db, "users", targetUid), (targetSnap) => {
                if (targetSnap.exists()) {
                  applyUserSnapshotToLocalState(targetSnap.data());
                } else {
                  updateAuthStatusUI();
                  updateServiceCardsVisualState();
                  listenToAnnouncements();
                }
              });
            } else {
              try {
                settingsAssignedRooms = JSON.parse(localStorage.getItem('assignedRooms') || '[]');
              } catch {
                settingsAssignedRooms = [];
              }
              try {
                settingsManagedClassRooms = JSON.parse(localStorage.getItem('managedClassRooms') || '[]');
              } catch {
                settingsManagedClassRooms = [];
              }
              hasNoAssignedRooms = settingsAssignedRooms.length === 0;
              renderSettingsRoomChips();
              renderSettingsClassRoomsButtons();
              updateAuthStatusUI();
              updateServiceCardsVisualState();
              listenToAnnouncements();
            }
            return;
          }
        } catch (err) {
          console.warn("Impersonation verify warning:", err);
        }
      }

      const userDocRef = doc(db, "users", user.uid);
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
                forceUserLogout("ไม่พบข้อมูลบัญชีผู้ใช้งานในระบบ (หรือบัญชีถูกลบแล้ว)");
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
        if (userData.role !== 'admin' && userData.isApproved === false) {
          forceUserLogout("สิทธิ์การใช้งานของคุณถูกระงับ กรุณาติดต่อผู้ดูแลระบบ");
          return;
        }

        if (userData.role === 'admin') {
          realAdminData = userData;
          autoSeedServicesToFirebase();
        } else {
          realAdminData = null;
        }

        applyUserSnapshotToLocalState(userData);
      }, (err) => {
        console.error("User doc listen error:", err);
      });
    } else {
      realAdminData = null;
      localStorage.removeItem('currentUserId');
      localStorage.removeItem('isImpersonating');
      localStorage.removeItem('impersonatedUserId');
      localStorage.removeItem('adminBackupSession');
      setGuestLocalStorage();
      localStorage.removeItem('inspectorName');
      localStorage.removeItem('username');
      localStorage.removeItem('ownClass');
      localStorage.removeItem('assignedRooms');
      localStorage.removeItem('managedClassRooms');
      localStorage.removeItem('userPermissions');
      localStorage.removeItem('allowedServices');
      settingsAssignedRooms = [];
      hasNoAssignedRooms = true;
      settingsManagedClassRooms = [];
      initialLoadedClassRooms = [];
      renderSettingsRoomChips();
      renderSettingsClassRoomsButtons();

      updateAuthStatusUI();
      updateServiceCardsVisualState();
      listenToAnnouncements();
    }
  });

  function setGuestLocalStorage() {
    localStorage.setItem('isInspectorLoggedIn', 'false');
    localStorage.setItem('userRole', 'guest');
    localStorage.setItem('isApproved', 'false');
  }

  async function forceUserLogout(message) {
    realAdminData = null;
    localStorage.removeItem('currentUserId');
    localStorage.removeItem('isImpersonating');
    localStorage.removeItem('impersonatedUserId');
    localStorage.removeItem('adminBackupSession');
    setGuestLocalStorage();
    localStorage.removeItem('inspectorName');
    localStorage.removeItem('username');
    localStorage.removeItem('ownClass');
    localStorage.removeItem('assignedRooms');
    localStorage.removeItem('managedClassRooms');
    settingsAssignedRooms = [];
    hasNoAssignedRooms = true;
    settingsManagedClassRooms = [];
    initialLoadedClassRooms = [];

    try {
      await signOut(auth);
    } catch (e) {}

    updateAuthStatusUI();
    await popupAlert(message, "สถานะบัญชีถูกเปลี่ยนแปลง", "warning");
    window.location.href = 'pages/login.html';
  }

  const updateAuthStatusUI = () => {
    ensureImpersonationBanner();

    const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
    const fullName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
    const userRole = localStorage.getItem('userRole') || 'guest';
    const isApproved = localStorage.getItem('isApproved') === 'true';
    const savedOwnClass = localStorage.getItem('ownClass') || '';
    const impersonating = isImpersonatingMode();

    if (settingsBtn) {
      settingsBtn.style.display = 'inline-flex';
    }

    if (profileOwnClassInput) {
      profileOwnClassInput.value = savedOwnClass;
      profileOwnClassInput.disabled = impersonating;
      renderOwnClassQuickButtons();
    }

    try {
      const savedRooms = JSON.parse(localStorage.getItem('assignedRooms') || '[]');
      if (Array.isArray(savedRooms)) {
        settingsAssignedRooms = [...savedRooms];
        hasNoAssignedRooms = savedRooms.length === 0;
        renderSettingsRoomChips();
      }
    } catch(e) {}

    try {
      const savedClassRooms = JSON.parse(localStorage.getItem('managedClassRooms') || '[]');
      if (Array.isArray(savedClassRooms)) {
        settingsManagedClassRooms = [...savedClassRooms];
        renderSettingsClassRoomsButtons();
      }
    } catch(e) {}

    if (adminPortalCard) {
      if (isInspectorLoggedIn && userRole === 'admin') {
        adminPortalCard.style.setProperty('display', 'flex', 'important');
      } else {
        adminPortalCard.style.setProperty('display', 'none', 'important');
      }
    }

    if (isInspectorLoggedIn) {
      if (userStatusText) {
        userStatusText.textContent = impersonating
          ? `${fullName} (กลับสู่โหมดแอดมิน)`
          : `${fullName} (ออกจากระบบ)`;
      }
      if (userStatusIcon) {
        userStatusIcon.className = impersonating
          ? 'fa-solid fa-rotate-left'
          : 'fa-solid fa-right-from-bracket';
      }
      if (settingsUserRoleText) {
        if (impersonating) {
          settingsUserRoleText.textContent = `${fullName} (โหมดดูสิทธิ์ - แก้ไขไม่ได้)`;
          settingsUserRoleText.style.color = '#f6ad55';
        } else if (userRole === 'admin') {
          settingsUserRoleText.textContent = `${fullName} (ผู้ดูแลระบบ)`;
          settingsUserRoleText.style.color = '#eab308';
        } else if (isApproved) {
          settingsUserRoleText.textContent = `${fullName} (ผู้ตรวจสอบ)`;
          settingsUserRoleText.style.color = 'var(--primary-color)';
        } else {
          settingsUserRoleText.textContent = `${fullName} (รออนุมัติสิทธิ์)`;
          settingsUserRoleText.style.color = '#e53e3e';
        }
      }

      if (profileTitleSelect && profileNameInput) {
        let matchedTitle = "นาย";
        let cleanName = fullName;

        for (const title of titlePrefixes) {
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
        settingsAddRoomBtn.style.opacity = impersonating ? '0.5' : '1';
      }
      if (saveProfileNameBtn) {
        saveProfileNameBtn.disabled = impersonating;
        saveProfileNameBtn.style.opacity = impersonating ? '0.5' : '1';
        saveProfileNameBtn.innerHTML = impersonating
          ? '<i class="fa-solid fa-lock"></i> โหมดดูสิทธิ์ (ห้ามบันทึกทับบัญชีนี้)'
          : '<i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลส่วนตัว';
      }

      if (nameSettingContainer) nameSettingContainer.style.display = 'flex';
    } else {
      if (userStatusText) userStatusText.textContent = 'เข้าสู่ระบบ';
      if (userStatusIcon) userStatusIcon.className = 'fa-solid fa-right-to-bracket';
      if (settingsUserRoleText) {
        settingsUserRoleText.textContent = 'ผู้เยี่ยมชม (ปรับแต่งธีม/สีได้)';
        settingsUserRoleText.style.color = '#38bdf8';
      }
      if (nameSettingContainer) nameSettingContainer.style.display = 'none';
    }
  };

  updateAuthStatusUI();

  async function saveProfileAndRoomsData() {
    if (blockImpersonationWrite("แก้ไขหรือบันทึกข้อมูลส่วนตัวและห้อง")) {
      return false;
    }

    const selectedTitle = profileTitleSelect ? profileTitleSelect.value : '';
    const enteredName = profileNameInput ? profileNameInput.value.trim() : '';
    const ownClassVal = profileOwnClassInput ? profileOwnClassInput.value.trim() : '';

    if (!enteredName) {
      await popupAlert('กรุณากรอกชื่อ-นามสกุลในหน้าตั้งค่าก่อนบันทึกครับ', 'ข้อมูลไม่ครบถ้วน', 'warning');
      if (profileNameInput) profileNameInput.focus();
      return false;
    }

    const oldDisplayName = localStorage.getItem('inspectorName') || '';
    const fullDisplayName = `${selectedTitle}${enteredName}`;
    const roomsToSave = hasNoAssignedRooms ? [] : [...settingsAssignedRooms];
    const classRoomsToSave = [...settingsManagedClassRooms];

    try {
      if (saveProfileNameBtn) {
        saveProfileNameBtn.disabled = true;
        saveProfileNameBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังบันทึก...';
      }

      localStorage.setItem('inspectorName', fullDisplayName);
      localStorage.setItem('ownClass', ownClassVal);
      localStorage.setItem('assignedRooms', JSON.stringify(roomsToSave));
      localStorage.setItem('managedClassRooms', JSON.stringify(classRoomsToSave));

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

      window.dispatchEvent(new CustomEvent('appProfileUpdated', {
        detail: {
          name: fullDisplayName,
          ownClass: ownClassVal,
          assignedRooms: roomsToSave,
          managedClassRooms: classRoomsToSave
        }
      }));

      updateAuthStatusUI();

      const ownClassText = ownClassVal || 'ไม่ได้ระบุ';
      const roomsText = roomsToSave.length > 0
        ? roomsToSave.map(r => formatRoomDisplayName(r)).join(', ')
        : 'ไม่มีหมายเลขห้องที่ดูแล';
      const classRoomsText = classRoomsToSave.length > 0
        ? classRoomsToSave.join(', ')
        : 'ไม่มีห้องเรียนที่อยู่หรือดูแล';

      await popupAlert(
        `ชื่อผู้ใช้: ${fullDisplayName}\nชั้นเรียนของตัวเอง: ${ownClassText}\nหมายเลขห้องที่ดูแล: ${roomsText}\nห้องเรียนที่อยู่หรือดูแล: ${classRoomsText}`,
        'บันทึกข้อมูลตั้งค่าสำเร็จ!',
        'success'
      );
      return true;
    } catch (err) {
      console.error("Error updating profile settings:", err);
      await popupAlert('เกิดข้อผิดพลาดในการบันทึกข้อมูลตั้งค่า', 'บันทึกไม่สำเร็จ', 'danger');
      return false;
    } finally {
      if (saveProfileNameBtn && !isImpersonatingMode()) {
        saveProfileNameBtn.disabled = false;
        saveProfileNameBtn.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> บันทึกข้อมูลส่วนตัว';
      }
    }
  }

  if (saveProfileNameBtn) {
    saveProfileNameBtn.onclick = saveProfileAndRoomsData;
  }

  if (loginTriggerBtn) {
    loginTriggerBtn.onclick = async (e) => {
      if (isImpersonatingMode()) {
        e.preventDefault();
        if (window.PermGuard && typeof window.PermGuard.exitImpersonation === 'function') {
          window.PermGuard.exitImpersonation();
        } else {
          await exitImpersonationAndReturnAdmin();
        }
        return;
      }

      const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
      if (isInspectorLoggedIn) {
        e.preventDefault();
        const confirmed = await popupConfirm(
          'คุณต้องการออกจากระบบหรือไม่?',
          'ยืนยันการออกจากระบบ',
          'ออกจากระบบ',
          true
        );
        if (confirmed) {
          realAdminData = null;
          localStorage.removeItem('currentUserId');
          setGuestLocalStorage();
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('username');
          localStorage.removeItem('ownClass');
          localStorage.removeItem('assignedRooms');
          localStorage.removeItem('managedClassRooms');
          localStorage.removeItem('userPermissions');
          localStorage.removeItem('allowedServices');
          settingsAssignedRooms = [];
          hasNoAssignedRooms = true;
          settingsManagedClassRooms = [];
          initialLoadedClassRooms = [];

          try {
            await signOut(auth);
          } catch (err) {}

          updateAuthStatusUI();
          window.location.reload();
        }
      }
    };
  }

  // -------------------------------------------------------------
  // 5. Theme & Modal Controls
  // -------------------------------------------------------------
  function initThemeAndColor() {
    const savedTheme = localStorage.getItem('appTheme') || localStorage.getItem('theme') || 'dark';
    applyTheme(savedTheme);

    const savedColor = localStorage.getItem('appPrimaryColor') || localStorage.getItem('primaryColor') || DEFAULT_PRIMARY_COLOR;
    applyPrimaryColor(savedColor);
  }

  function applyTheme(theme) {
    if (theme === 'dark') {
      document.body.classList.add('dark-mode');
      if (modalThemeToggleBtn) modalThemeToggleBtn.textContent = 'สลับเป็นธีมสว่าง';
    } else {
      document.body.classList.remove('dark-mode');
      if (modalThemeToggleBtn) modalThemeToggleBtn.textContent = 'สลับเป็นธีมมืด';
    }
    localStorage.setItem('appTheme', theme);
    localStorage.setItem('theme', theme);
  }

  function applyPrimaryColor(colorHex) {
    document.documentElement.style.setProperty('--primary-color', colorHex);
    if (primaryColorPicker) primaryColorPicker.value = colorHex;
    localStorage.setItem('appPrimaryColor', colorHex);
    localStorage.setItem('primaryColor', colorHex);
  }

  initThemeAndColor();

  window.addEventListener('storage', (e) => {
    if (e.key === 'appTheme' || e.key === 'theme') {
      if (e.newValue) applyTheme(e.newValue);
    }
    if (e.key === 'appPrimaryColor' || e.key === 'primaryColor') {
      if (e.newValue) applyPrimaryColor(e.newValue);
    }
    if (['isInspectorLoggedIn', 'userRole', 'inspectorName', 'ownClass', 'assignedRooms', 'managedClassRooms', 'isImpersonating', 'allowedServices'].includes(e.key)) {
      updateAuthStatusUI();
      updateServiceCardsVisualState();
      listenToAnnouncements();
    }
  });

  const openModal = (e) => { 
    if (e) e.preventDefault();
    if (settingsModal) {
      fetchAvailableRoomsList();
      fetchAvailableClassRoomsList();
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

  if (saveSettingsBtn) {
    saveSettingsBtn.onclick = async () => {
      const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
      if (isInspectorLoggedIn && !isImpersonatingMode()) {
        const success = await saveProfileAndRoomsData();
        if (success) closeModal();
      } else {
        closeModal();
      }
    };
  }

  if (settingsModal) {
    settingsModal.onclick = (e) => {
      if (e.target === settingsModal) closeModal();
    };
  }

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

  // -------------------------------------------------------------
  // 6. Announcements Feed Logic
  // -------------------------------------------------------------
  function getTimestampMillis(createdAt) {
    if (!createdAt) return 0;
    if (typeof createdAt.toMillis === 'function') return createdAt.toMillis();
    if (createdAt.seconds) return createdAt.seconds * 1000;
    const parsed = new Date(createdAt).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  function listenToAnnouncements() {
    if (!newsBoardContainer) return;

    if (unsubscribeAnnouncements) {
      unsubscribeAnnouncements();
      unsubscribeAnnouncements = null;
    }

    const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
    const isApproved = localStorage.getItem('isApproved') === 'true';
    const userRole = localStorage.getItem('userRole') || 'guest';

    const allowedTargets = (isLoggedIn && (isApproved || userRole === 'admin')) 
      ? ["external", "internal", "all"] 
      : ["external", "all"];

    unsubscribeAnnouncements = onSnapshot(collection(db, "announcements"), (snapshot) => {
      if (snapshot.empty) {
        newsBoardContainer.innerHTML = `
          <div style="text-align: center; color: var(--nav-icon); padding: 20px; font-size: 0.9rem;">
            <i class="fa-regular fa-folder-open" style="font-size: 1.5rem; margin-bottom: 6px; display: block;"></i>
            ไม่มีข่าวประชาสัมพันธ์ในขณะนี้
          </div>`;
        return;
      }

      const filteredDocs = snapshot.docs
        .filter(docSnap => {
          const target = docSnap.data().target || 'external';
          return allowedTargets.includes(target);
        })
        .sort((a, b) => getTimestampMillis(b.data().createdAt) - getTimestampMillis(a.data().createdAt));

      renderAnnouncements({ empty: filteredDocs.length === 0, docs: filteredDocs, list: filteredDocs });
    }, (err) => {
      console.warn("Announcements listen error:", err);
    });
  }

  function renderAnnouncements(snapshot) {
    if (!newsBoardContainer) return;

    const docsList = snapshot.docs || snapshot.list || [];

    if (snapshot.empty || docsList.length === 0) {
      newsBoardContainer.innerHTML = `
        <div style="text-align: center; color: var(--nav-icon); padding: 20px; font-size: 0.9rem;">
          <i class="fa-regular fa-folder-open" style="font-size: 1.5rem; margin-bottom: 6px; display: block;"></i>
          ไม่มีข่าวประชาสัมพันธ์ในขณะนี้
        </div>`;
      return;
    }

    let html = '';
    let count = 0;

    docsList.forEach((docSnap) => {
      if (count >= 10) return;
      count++;

      const news = docSnap.data();
      const newsId = docSnap.id;
      const target = news.target || 'external';

      let dateText = "ไม่ระบุวันที่";
      if (news.createdAt) {
        const dateObj = news.createdAt.seconds ? new Date(news.createdAt.seconds * 1000) : new Date(news.createdAt);
        dateText = `${dateObj.getDate()} ${getMonthNameThai(dateObj.getMonth())} ${dateObj.getFullYear() + 543}`;
      }

      let targetBadgeHtml = '';
      if (target === 'internal') {
        targetBadgeHtml = `<span style="background: rgba(241, 196, 15, 0.16); color: #eab308; font-size: 0.72rem; padding: 2px 8px; border-radius: 12px; font-weight: 500;"><i class="fa-solid fa-lock"></i> ข่าวเฉพาะสมาชิก</span>`;
      }

      const displayImgUrl = normalizeImageUrl(news.imageUrl);
      const imageThumb = displayImgUrl ? `
        <div style="width: 70px; height: 70px; flex-shrink: 0; border-radius: 8px; overflow: hidden; border: 1px solid var(--modal-border);">
          <img src="${escapeHtml(displayImgUrl)}" referrerpolicy="no-referrer" alt="ภาพข่าว" style="width: 100%; height: 100%; object-fit: cover;">
        </div>` : '';

      html += `
        <div class="news-item-card" data-id="${escapeHtml(newsId)}">
          ${imageThumb}
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap;">
              ${targetBadgeHtml}
              <span style="background: rgba(49, 151, 149, 0.15); color: var(--primary-color, #319795); font-size: 0.75rem; padding: 2px 8px; border-radius: 12px; font-weight: 500;">
                ${escapeHtml(news.badge || 'ข่าวสาร')}
              </span>
              <span style="font-size: 0.75rem; color: var(--nav-icon);"><i class="fa-regular fa-clock"></i> ${dateText}</span>
            </div>
            <h4 style="margin: 0 0 4px 0; font-size: 0.95rem; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${escapeHtml(news.title)}
            </h4>
            <p style="margin: 0; font-size: 0.85rem; color: var(--nav-icon); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.4;">
              ${escapeHtml(news.description)}
            </p>
          </div>
        </div>`;
    });

    newsBoardContainer.innerHTML = html;

    document.querySelectorAll('.news-item-card').forEach(card => {
      card.onclick = () => {
        const id = card.dataset.id;
        const targetDoc = docsList.find(d => d.id === id);
        if (targetDoc) {
          showNewsDetailModal(targetDoc.data());
        }
      };
    });
  }

  function showNewsDetailModal(news) {
    let detailModal = document.getElementById('newsDetailModal');

    if (!detailModal) {
      detailModal = document.createElement('div');
      detailModal.id = 'newsDetailModal';
      detailModal.className = 'modal-overlay';
      detailModal.innerHTML = `
        <div class="modal-card" style="max-width: 550px; width: 92%; max-height: 85vh; overflow-y: auto;">
          <div class="modal-header" style="align-items: flex-start;">
            <div>
              <span id="modalNewsBadge" style="background: rgba(49, 151, 149, 0.15); color: var(--primary-color, #319795); font-size: 0.75rem; padding: 2px 8px; border-radius: 12px; font-weight: 500;"></span>
              <h3 id="modalNewsTitle" style="margin: 6px 0 0 0; color: var(--modal-text); font-size: 1.1rem;"></h3>
            </div>
            <button id="closeNewsModalBtn" class="modal-close-btn" aria-label="ปิดหน้าต่าง">&times;</button>
          </div>
          <div id="modalNewsImgBox" style="margin-bottom: 12px; text-align: center; display: none;">
            <img id="modalNewsImg" referrerpolicy="no-referrer" src="" alt="รูปข่าว" style="max-width: 100%; max-height: 280px; border-radius: 10px; object-fit: contain; border: 1px solid var(--modal-border);">
          </div>
          <p id="modalNewsDesc" style="font-size: 0.92rem; color: var(--modal-text); line-height: 1.65; white-space: pre-line; margin-bottom: 15px;"></p>
          <div class="modal-footer" style="justify-content: flex-end; margin-top: 0;">
            <button id="okNewsModalBtn" class="btn btn-primary" style="padding: 6px 16px; font-size: 0.85rem;">ปิดหน้าต่าง</button>
          </div>
        </div>`;
      document.body.appendChild(detailModal);

      const closeBtn = detailModal.querySelector('#closeNewsModalBtn');
      const okBtn = detailModal.querySelector('#okNewsModalBtn');
      const closeModalHandler = () => {
        detailModal.classList.remove('active');
        detailModal.style.display = 'none';
      };

      if (closeBtn) closeBtn.onclick = closeModalHandler;
      if (okBtn) okBtn.onclick = closeModalHandler;
      detailModal.onclick = (e) => { if (e.target === detailModal) closeModalHandler(); };
    }

    document.getElementById('modalNewsBadge').textContent = news.badge || 'ข่าวสาร';
    document.getElementById('modalNewsTitle').textContent = news.title;
    document.getElementById('modalNewsDesc').textContent = news.description;

    const imgBox = document.getElementById('modalNewsImgBox');
    const imgEl = document.getElementById('modalNewsImg');
    const displayImgUrl = normalizeImageUrl(news.imageUrl);

    if (displayImgUrl) {
      imgEl.src = displayImgUrl;
      imgBox.style.display = 'block';
    } else {
      imgBox.style.display = 'none';
      imgEl.src = '';
    }

    detailModal.style.display = 'flex';
    detailModal.classList.add('active');
  }

  function getMonthNameThai(m) {
    const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
    return months[m] || '';
  }
});