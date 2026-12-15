// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { 
  onAuthStateChanged, signOut, sendPasswordResetEmail 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { 
  collection, onSnapshot, doc, updateDoc, deleteDoc, serverTimestamp, getDoc, setDoc, deleteField, writeBatch 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// -------------------------------------------------------------
// 1. Firebase Initialization
// -------------------------------------------------------------
const { db, auth } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

const GOOGLE_APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzuWIkLFFM6qgIOUr5FlLUn6LMP51IV3iC8A6i72EunfxglpR0EpYFy3OYyTv7rxiFT/exec";

// ============================================================================
// 0. ระบบ Custom Popup Modal (ครอบคลุม 100% แทน alert(), confirm() และ prompt())
// ============================================================================
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ensureAdminPopupStyle() {
  if (document.getElementById('adminCustomPopupStyle')) return;
  const style = document.createElement('style');
  style.id = 'adminCustomPopupStyle';
  style.textContent = `
    .admin-custom-popup-overlay {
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
    .admin-custom-popup-overlay.active {
      display: flex !important;
    }
    .admin-custom-popup-card {
      background: #1a202c;
      color: #f7fafc;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 20px;
      width: 100%;
      max-width: 420px;
      padding: 26px 24px 22px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
      animation: adminPopupBounce 0.22s cubic-bezier(0.16, 1, 0.3, 1);
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    body:not(.dark-mode) .admin-custom-popup-card {
      background: #ffffff;
      color: #1e293b;
      border-color: #cbd5e1;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.2);
    }
    @keyframes adminPopupBounce {
      from { opacity: 0; transform: scale(0.9) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .admin-custom-popup-icon {
      width: 60px;
      height: 60px;
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.65rem;
      margin-bottom: 14px;
    }
    .admin-custom-popup-icon.success {
      background: rgba(49, 151, 149, 0.16);
      color: var(--primary-color, #319795);
      border: 1px solid rgba(49, 151, 149, 0.4);
    }
    .admin-custom-popup-icon.warning {
      background: rgba(245, 158, 11, 0.16);
      color: #f59e0b;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .admin-custom-popup-icon.danger {
      background: rgba(239, 68, 68, 0.16);
      color: #fc8181;
      border: 1px solid rgba(239, 68, 68, 0.4);
    }
    .admin-custom-popup-icon.info {
      background: rgba(56, 189, 248, 0.16);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.4);
    }
    .admin-custom-popup-title {
      margin: 0 0 8px;
      font-size: 1.14rem;
      font-weight: 600;
    }
    .admin-custom-popup-msg {
      margin: 0 0 20px;
      font-size: 0.92rem;
      color: #a0aec0;
      line-height: 1.55;
      white-space: pre-line;
      word-break: break-word;
    }
    body:not(.dark-mode) .admin-custom-popup-msg {
      color: #64748b;
    }
    .admin-custom-popup-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      width: 100%;
    }
    .admin-popup-btn {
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
    .admin-popup-btn.primary {
      background: var(--primary-color, #319795);
      color: #ffffff;
    }
    .admin-popup-btn.primary:hover {
      filter: brightness(1.08);
      transform: translateY(-1px);
    }
    .admin-popup-btn.danger {
      background: #ef4444;
      color: #ffffff;
    }
    .admin-popup-btn.danger:hover {
      background: #dc2626;
      transform: translateY(-1px);
    }
    .admin-popup-btn.outline {
      background: rgba(255, 255, 255, 0.06);
      color: inherit;
      border-color: rgba(148, 163, 184, 0.35);
    }
    body:not(.dark-mode) .admin-popup-btn.outline {
      background: #f1f5f9;
      border-color: #cbd5e1;
    }
    .admin-popup-btn.outline:hover {
      border-color: var(--primary-color, #319795);
    }
  `;
  document.head.appendChild(style);
}

function showAdminPopup({
  title = "แจ้งเตือน",
  message = "",
  type = "info",
  confirmText = "ตกลง",
  cancelText = "",
  dangerConfirm = false
}) {
  ensureAdminPopupStyle();
  return new Promise((resolve) => {
    let overlay = document.getElementById("adminCustomPopupOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "adminCustomPopupOverlay";
      overlay.className = "admin-custom-popup-overlay";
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
      <div class="admin-custom-popup-card" role="dialog" aria-modal="true">
        <div class="admin-custom-popup-icon ${escapeHtml(type)}">
          <i class="fa-solid ${iconCls}"></i>
        </div>
        <h3 class="admin-custom-popup-title">${escapeHtml(title)}</h3>
        <p class="admin-custom-popup-msg">${escapeHtml(message)}</p>
        <div class="admin-custom-popup-actions">
          ${
            cancelText
              ? `<button type="button" class="admin-popup-btn outline" id="adminPopupCancelBtn">${escapeHtml(cancelText)}</button>`
              : ""
          }
          <button type="button" class="admin-popup-btn ${dangerConfirm ? "danger" : "primary"}" id="adminPopupConfirmBtn">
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

    const confirmBtn = document.getElementById("adminPopupConfirmBtn");
    const cancelBtn = document.getElementById("adminPopupCancelBtn");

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
  const cleanMsg = String(message || "").replace(/^(⚠️|✅|❌|ℹ️|🔒|⛔)\s*/g, "");
  return showAdminPopup({
    title,
    message: cleanMsg,
    type,
    confirmText: "ตกลง"
  });
}

function popupConfirm(message, title = "ยืนยันการดำเนินการ", confirmText = "ยืนยัน", dangerConfirm = false) {
  return showAdminPopup({
    title,
    message,
    type: dangerConfirm ? "danger" : "warning",
    confirmText,
    cancelText: "ยกเลิก",
    dangerConfirm
  });
}

// เผยแพร่ฟังก์ชันกลางให้สคริปต์อื่นในหน้าเดียวกันเรียกใช้ป็อปอัพชุดเดียวกัน
window.showCustomPopup = showAdminPopup;
window.alert = (msg) => {
  popupAlert(msg, "แจ้งเตือน", "info");
};

// โครงสร้างระบบหลักและสิทธิ์ย่อยมาตรฐานข้างในแต่ละระบบ
const SYSTEM_MODULES = [
  {
    moduleId: 'readiness',
    title: 'แบบตรวจความพร้อมห้องเรียน',
    icon: 'fa-solid fa-file-signature',
    keywords: ['readiness', 'แบบตรวจความพร้อม', 'แบบตรวจ', 'a4'],
    permissions: [
      {
        key: 'canSaveReadiness',
        label: 'บันทึกและแก้ไขแบบตรวจ',
        desc: 'กรอกข้อมูล บันทึก และแก้ไขแบบตรวจความพร้อมห้องเรียนลงระบบ',
        defaultInspector: true
      },
      {
        key: 'canViewReadinessHistory',
        label: 'ดูประวัติและพิมพ์แบบตรวจ',
        desc: 'เปิดดูรายการประวัติที่บันทึกไว้ย้อนหลัง และสั่งพิมพ์เอกสารแบบตรวจ',
        defaultInspector: true
      },
      {
        key: 'canDeleteReadiness',
        label: 'ลบรายการแบบตรวจ',
        desc: 'ลบข้อมูลแบบตรวจความพร้อมห้องเรียนออกจากประวัติในระบบ',
        defaultInspector: false
      }
    ]
  },
  {
    moduleId: 'fieldtrip',
    title: 'ระบบกำหนดการทัศนศึกษา',
    icon: 'fa-solid fa-bus',
    keywords: ['fieldtrip', 'trip', 'ทัศนศึกษา', 'กำหนดการ'],
    permissions: [
      {
        key: 'canAckFieldtrip',
        label: 'กดยืนยันรับทราบกำหนดการ',
        desc: 'กดปุ่มยืนยันรับทราบกำหนดการทัศนศึกษาเมื่อมีรายชื่อเป็นผู้ดูแล',
        defaultInspector: true
      },
      {
        key: 'canViewFieldtripBoard',
        label: 'ดูบอร์ดสถานะการรับทราบ',
        desc: 'ดูสรุปสถานะการรับทราบของอาจารย์ทั้งหมด และส่งออกไฟล์ CSV',
        defaultInspector: false
      },
      {
        key: 'canManageFieldtrip',
        label: 'จัดการกำหนดการและเอกสาร',
        desc: 'อัปโหลดเอกสาร เพิ่ม/แก้ไข/ลบกำหนดการแยกตามวัน และจัดการรายชื่อครูผู้ดูแล',
        defaultInspector: false
      }
    ]
  },
  {
    moduleId: 'calendar',
    title: 'ปฏิทินงานและกิจกรรมรวม',
    icon: 'fa-solid fa-calendar-days',
    keywords: ['calendar', 'event', 'schedule', 'ปฏิทิน', 'กิจกรรม'],
    permissions: [
      {
        key: 'canAddCalendarEvent',
        label: 'เพิ่มและลบงานบนปฏิทิน',
        desc: 'เพิ่มรายการนัดหมายหรืองานส่วนตัวลงในปฏิทินและลบรายการที่สร้างไว้',
        defaultInspector: true
      },
      {
        key: 'canViewSyncedSchedules',
        label: 'ดูข้อมูลซิงค์ตารางตรวจและทัศนศึกษา',
        desc: 'แสดงรายการตารางตรวจห้องเรียนและกำหนดการทัศนศึกษาบนปฏิทินรวม',
        defaultInspector: true
      }
    ]
  },
  {
    moduleId: 'asset_inspection',
    title: 'ระบบตรวจนับครุภัณฑ์ประจำปีการศึกษา',
    icon: 'fa-solid fa-clipboard-check',
    keywords: ['asset_inspection', 'ตรวจนับครุภัณฑ์', 'ตรวจนับ'],
    permissions: [
      {
        key: 'canViewAssetInspection',
        label: 'ดูข้อมูลและพิมพ์แบบตรวจนับครุภัณฑ์',
        desc: 'เข้าดูสรุปผลการตรวจนับครุภัณฑ์ประจำปีการศึกษา ส่งออก CSV และพิมพ์เอกสาร A4',
        defaultInspector: true
      },
      {
        key: 'canInspectAssets',
        label: 'บันทึกและแก้ไขรายการตรวจนับครุภัณฑ์',
        desc: 'เพิ่ม แก้ไข ลบรายการครุภัณฑ์ที่ตรวจนับ (จำนวน ใช้ได้ ชำรุด หมายเหตุ)',
        defaultInspector: false
      },
      {
        key: 'canManageAssetSchedule',
        label: 'จัดการวันที่ตรวจนับ แผนก/ห้อง และปีการศึกษา',
        desc: 'เพิ่ม แก้ไข ลบวันที่ตรวจนับ แผนก/ห้องเรียน และสร้างรอบปีการศึกษาใหม่',
        defaultInspector: false
      },
      {
        key: 'canManageAssetInspectors',
        label: 'จัดการรายชื่อครูผู้รับผิดชอบตรวจครุภัณฑ์',
        desc: 'กำหนดรายชื่ออาจารย์ผู้มีสิทธิ์ตรวจนับครุภัณฑ์ในหน้าตรวจนับ',
        defaultInspector: false
      }
    ]
  },
  {
    moduleId: 'assets',
    title: 'ระบบคลังครุภัณฑ์และสแกนเบิกจ่าย',
    icon: 'fa-solid fa-boxes-stacked',
    keywords: ['asset', 'inventory', 'requisition', 'qr', 'ครุภัณฑ์', 'พัสดุ', 'เบิก'],
    permissions: [
      {
        key: 'canViewAssets',
        label: 'ดูคลังครุภัณฑ์และยอดคงเหลือ',
        desc: 'ดูรายการครุภัณฑ์ในคลัง ยอดคงเหลือ ประวัติการเบิกทั้งหมด และส่งออก CSV',
        defaultInspector: true
      },
      {
        key: 'canRequisitionAssets',
        label: 'สแกนบาร์โค้ดเบิกครุภัณฑ์',
        desc: 'เปิดกล้องสแกนบาร์โค้ดหรือกรอกรหัสเพื่อทำรายการเบิกครุภัณฑ์',
        defaultInspector: true
      },
      {
        key: 'canManageAssets',
        label: 'จัดการสต็อกและคลังครุภัณฑ์',
        desc: 'เพิ่ม แก้ไข ลบรายการครุภัณฑ์ เติมสต็อก และยกเลิกใบเบิกเพื่อคืนยอดเข้าคลัง',
        defaultInspector: false
      }
    ]
  },
  {
    moduleId: 'reports',
    title: 'ระบบรายงานสรุปผลและสถิติ',
    icon: 'fa-solid fa-chart-pie',
    keywords: ['report', 'dashboard', 'stat', 'รายงาน', 'สถิติ'],
    permissions: [
      {
        key: 'canViewReports',
        label: 'ดูรายงานสรุปผลและประวัติการตรวจสอบ',
        desc: 'เข้าดูสถิติภาพรวม และประวัติการตรวจย้อนหลัง',
        defaultInspector: true
      },
      {
        key: 'canExportReports',
        label: 'ส่งออกรายงาน / พิมพ์เอกสารสรุปผล',
        desc: 'ดาวน์โหลดไฟล์สรุปผลหรือสั่งพิมพ์รายงานประจำวัน/ประจำเดือน',
        defaultInspector: true
      }
    ]
  },
  {
    moduleId: 'inspection',
    title: 'ระบบตรวจความพร้อมห้องเรียน (หน้าหลัก)',
    icon: 'fa-solid fa-chalkboard-user',
    keywords: ['inspection', 'classroom', 'room', 'ตรวจห้อง', 'ห้องเรียน'],
    permissions: [
      {
        key: 'canInspectRooms',
        label: 'ตรวจเช็กและอัปเดตสถานะห้องเรียน',
        desc: 'เปิด/ปิดไฟ, เบรกเกอร์, แอร์, ล็อกประตู และอัปโหลดรูปภาพหลักฐาน',
        defaultInspector: true
      },
      {
        key: 'canViewAllRooms',
        label: 'ดูข้อมูลห้องเรียนทั้งหมดในโรงเรียน',
        desc: 'หากปิดไว้ ผู้ใช้จะมองเห็นเฉพาะห้องที่ตนเองได้รับมอบหมายให้ดูแลเท่านั้น',
        defaultInspector: false
      },
      {
        key: 'canManageSchedules',
        label: 'แก้ไขตารางเรียน / ตารางการใช้ห้อง',
        desc: 'เพิ่ม แก้ไข หรือลบคาบเรียนในตารางของห้องเรียน',
        defaultInspector: false
      },
      {
        key: 'canCompleteInspection',
        label: 'บันทึกสถานะตรวจสอบเสร็จสิ้นประจำวัน',
        desc: 'กดปุ่มยืนยันตรวจเสร็จสิ้นประจำวันหรือยกเลิกสถานะเพื่อแก้ไขข้อมูล',
        defaultInspector: true
      },
      {
        key: 'canDeletePhotos',
        label: 'ลบรูปภาพหลักฐานที่อัปโหลดแล้ว',
        desc: 'ลบรูปภาพหลักฐานออกจากห้องเรียนและโฟลเดอร์ Google Drive',
        defaultInspector: true
      },
      {
        key: 'canManageRooms',
        label: 'เพิ่มหรือลบห้องเรียนในระบบ',
        desc: 'จัดการโครงสร้างห้องเรียนหลักของสถานศึกษา',
        defaultInspector: false
      }
    ]
  }
];

// แม่แบบกลุ่มสิทธิ์มาตรฐาน (กรณีแอดมินยังไม่เคยสร้างเอง)
const BUILTIN_PERMISSION_TEMPLATES = [
  {
    id: 'tpl_inspector_default',
    name: 'ครูผู้ตรวจทั่วไป',
    color: '#319795',
    matchKeywords: ['inspection', 'readiness', 'calendar', 'fieldtrip', 'reports'],
    allowedPermKeys: [
      'canInspectRooms', 'canCompleteInspection', 'canDeletePhotos',
      'canSaveReadiness', 'canViewReadinessHistory',
      'canAddCalendarEvent', 'canViewSyncedSchedules',
      'canAckFieldtrip', 'canViewReports', 'canExportReports'
    ]
  },
  {
    id: 'tpl_executive_readonly',
    name: 'ผู้บริหาร (ดูรายงานอย่างเดียว)',
    color: '#38bdf8',
    matchKeywords: ['reports', 'inspection', 'readiness', 'assets', 'asset_inspection', 'fieldtrip', 'calendar'],
    allowedPermKeys: [
      'canViewReports', 'canExportReports',
      'canViewAllRooms', 'canViewReadinessHistory',
      'canViewAssets', 'canViewAssetInspection',
      'canViewFieldtripBoard', 'canViewSyncedSchedules'
    ]
  },
  {
    id: 'tpl_asset_staff',
    name: 'เจ้าหน้าที่พัสดุ / ครุภัณฑ์',
    color: '#fbbf24',
    matchKeywords: ['assets', 'asset_inspection', 'reports', 'calendar'],
    allowedPermKeys: [
      'canViewAssets', 'canRequisitionAssets', 'canManageAssets',
      'canViewAssetInspection', 'canInspectAssets', 'canManageAssetSchedule', 'canManageAssetInspectors',
      'canViewReports', 'canExportReports', 'canViewSyncedSchedules'
    ]
  },
  {
    id: 'tpl_activity_pr',
    name: 'งานกิจกรรมและทัศนศึกษา',
    color: '#c084fc',
    matchKeywords: ['fieldtrip', 'calendar'],
    allowedPermKeys: [
      'canAckFieldtrip', 'canViewFieldtripBoard', 'canManageFieldtrip',
      'canAddCalendarEvent', 'canViewSyncedSchedules'
    ]
  }
];

let cachedServicesList = [];
let permissionTemplatesList = [];
let customPermissionsList = [];
let unsubscribeServicesListener = null;
let unsubscribePermConfigListener = null;

// Global DOM Variables
let globalLoader, userTableBody, refreshBtn, logoutBtn, adminUserName;
let storageHistoryBtn, storageModal, closeStorageModal;
let unsubscribeUsersListener = null;

// DOM Variables สำหรับระบบตั้งค่าข้อมูลส่วนกลาง
let tabConfigBtn, configTabSection, globalTermInput, globalYearInput, saveGlobalConfigBtn;
let adminAddRoomInput, adminAddRoomBtn, adminMasterRoomContainer;
let masterRoomsData = {};

const SCHEDULE_DAY_LABELS = {
  mon: 'วันจันทร์',
  tue: 'วันอังคาร',
  wed: 'วันพุธ',
  thu: 'วันพฤหัสบดี',
  fri: 'วันศุกร์'
};
let activeMasterScheduleDay = ['mon', 'tue', 'wed', 'thu', 'fri'][new Date().getDay() - 1] || 'mon';
let masterPresetsData = {
  teachers: [],
  subjects: [],
  classGroups: [],
  periodTimes: []
};

// ข้อมูลผู้ใช้ทั้งหมดและการเลือกหลายคน
let cachedUsersMap = {};
let selectedUserIdsSet = new Set();

// -------------------------------------------------------------
// Helper ซิงก์สิทธิ์จัดการคลังครุภัณฑ์กับ settings/asset_inventory_permissions
// -------------------------------------------------------------
async function syncAssetInventoryPermissionsDoc(userUpdatesList) {
  try {
    const permDocRef = doc(db, "settings", "asset_inventory_permissions");
    const permSnap = await getDoc(permDocRef);
    const prevData = permSnap.exists() ? permSnap.data() : {};
    let uids = Array.isArray(prevData.authorizedUids) ? [...prevData.authorizedUids] : [];
    let names = Array.isArray(prevData.authorizedNames) ? [...prevData.authorizedNames] : [];

    userUpdatesList.forEach(({ userId, userName, canManageAssets }) => {
      if (typeof canManageAssets !== 'boolean') return;
      const cleanName = String(userName || '').trim();
      if (canManageAssets) {
        if (userId && !uids.includes(userId)) uids.push(userId);
        if (cleanName && !names.includes(cleanName)) names.push(cleanName);
      } else {
        if (userId) uids = uids.filter(id => id !== userId);
        if (cleanName) names = names.filter(n => n !== cleanName);
      }
    });

    await setDoc(permDocRef, {
      authorizedUids: uids,
      authorizedNames: names,
      updatedAt: serverTimestamp()
    }, { merge: true });
  } catch (err) {
    console.warn("syncAssetInventoryPermissionsDoc warning:", err);
  }
}

// -------------------------------------------------------------
// 2. DOM Initialization & Event Handlers
// -------------------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
  // 📌 กู้คืนสิทธิ์ Admin อัตโนมัติ หากกดปุ่ม Back กลับมาจากโหมดเข้าดูในฐานะผู้ใช้อื่น
  if (localStorage.getItem('isImpersonating') === 'true') {
    try {
      const backup = JSON.parse(localStorage.getItem('adminBackupSession') || 'null');
      if (backup && backup.userRole === 'admin') {
        localStorage.setItem('inspectorName', backup.inspectorName || 'ผู้ดูแลระบบ');
        localStorage.setItem('userRole', 'admin');
        localStorage.setItem('isApproved', backup.isApproved || 'true');
        localStorage.setItem('ownClass', backup.ownClass || '');
        localStorage.setItem('assignedRooms', backup.assignedRooms || '[]');
        localStorage.setItem('managedClassRooms', backup.managedClassRooms || '[]');
        localStorage.setItem('userPermissions', backup.userPermissions || '{}');
        localStorage.setItem('allowedServices', backup.allowedServices || '[]');
        if (backup.currentUserId) localStorage.setItem('currentUserId', backup.currentUserId);
      }
    } catch (e) {}
    localStorage.removeItem('isImpersonating');
    localStorage.removeItem('impersonatedUserId');
    localStorage.removeItem('adminBackupSession');
  }

  const currentRole = localStorage.getItem('userRole');
  if (currentRole !== 'admin') {
    await popupAlert('เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่สามารถเข้าถึงหน้านี้ได้', 'ไม่มีสิทธิ์เข้าถึง', 'warning');
    window.location.href = 'login.html';
    return;
  }

  if (SCHOOL_INFO?.name) {
    document.title = `จัดการระบบ (Admin) - ${SCHOOL_INFO.name}`;
    const schoolNameDisplay = document.getElementById('schoolNameDisplay');
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
    }
  }

  globalLoader = document.getElementById('globalLoader');
  userTableBody = document.getElementById('userTableBody');
  refreshBtn = document.getElementById('refreshBtn');
  logoutBtn = document.getElementById('logoutBtn');
  adminUserName = document.getElementById('adminUserName');

  storageHistoryBtn = document.getElementById('storageHistoryBtn');
  storageModal = document.getElementById('storageModal');
  closeStorageModal = document.getElementById('closeStorageModal');

  tabConfigBtn = document.getElementById('tabConfigBtn');
  configTabSection = document.getElementById('configTabSection');
  globalTermInput = document.getElementById('globalTermInput');
  globalYearInput = document.getElementById('globalYearInput');
  saveGlobalConfigBtn = document.getElementById('saveGlobalConfigBtn');

  adminAddRoomInput = document.getElementById('adminAddRoomInput');
  adminAddRoomBtn = document.getElementById('adminAddRoomBtn');
  adminMasterRoomContainer = document.getElementById('adminMasterRoomContainer');

  initTheme();
  setupUserInfo();
  setupTabNavigation();
  injectAdminDynamicModals();
  setupPermissionControlsEvents();

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      localStorage.setItem('isInspectorLoggedIn', 'false');
      localStorage.removeItem('inspectorName');
      localStorage.removeItem('userRole');
      await popupAlert('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง', 'เซสชันหมดอายุ', 'warning');
      window.location.href = 'login.html';
      return;
    }

    listenToServicesRealtime();
    listenToPermissionConfigRealtime();
    listenToUsersRealtime();
    loadGlobalConfig();
    loadMasterRooms();
  });

  if (refreshBtn) refreshBtn.onclick = listenToUsersRealtime;
  if (saveGlobalConfigBtn) saveGlobalConfigBtn.onclick = saveGlobalConfig;

  if (adminAddRoomBtn) adminAddRoomBtn.onclick = handleAdminAddRoom;

  const saveAllMasterSchedulesBtn = document.getElementById('saveAllMasterSchedulesBtn');
  if (saveAllMasterSchedulesBtn) {
    saveAllMasterSchedulesBtn.onclick = () => saveMasterSchedulesToFirestore(null);
  }

  const masterRoomSearchInput = document.getElementById('masterRoomSearchInput');
  if (masterRoomSearchInput) {
    masterRoomSearchInput.oninput = () => renderMasterRooms();
  }

  const copyDayScheduleBtn = document.getElementById('copyDayScheduleBtn');
  if (copyDayScheduleBtn) {
    copyDayScheduleBtn.onclick = handleCopyDaySchedule;
  }

  document.querySelectorAll('#masterScheduleDayTabs .schedule-day-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.day === activeMasterScheduleDay);
    btn.onclick = () => {
      activeMasterScheduleDay = btn.dataset.day;
      document.querySelectorAll('#masterScheduleDayTabs .schedule-day-tab-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.day === activeMasterScheduleDay);
      });
      renderMasterRooms();
    };
  });

  if (adminAddRoomInput) {
    adminAddRoomInput.onkeydown = (e) => {
      const allowedControlKeys = ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter'];
      if (allowedControlKeys.includes(e.key) || e.ctrlKey || e.metaKey) {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleAdminAddRoom();
        }
        return;
      }

      const key = e.key.toUpperCase();
      if ((key === 'L' || key === 'R') && adminAddRoomInput.value.length === 0) return;
      if (/^[0-9]$/.test(key)) {
        if (!/^[LR]/i.test(adminAddRoomInput.value) && adminAddRoomInput.value.length >= 3) {
          e.preventDefault();
          return;
        }
        return;
      }
      e.preventDefault();
    };

    adminAddRoomInput.oninput = () => {
      let val = adminAddRoomInput.value.toUpperCase().replace(/[^0-9LR]/g, '');
      if (/^[LR]/.test(val)) {
        val = val.charAt(0) + val.slice(1).replace(/[^0-9]/g, '').slice(0, 3);
      } else {
        val = val.replace(/[^0-9]/g, '').slice(0, 3);
      }
      adminAddRoomInput.value = val;
    };
  }

  if (logoutBtn) {
    logoutBtn.onclick = async () => {
      const confirmed = await popupConfirm(
        "คุณต้องการออกจากระบบผู้ดูแลระบบใช่หรือไม่?",
        "ยืนยันการออกจากระบบ",
        "ออกจากระบบ",
        true
      );
      if (confirmed) {
        localStorage.setItem('isInspectorLoggedIn', 'false');
        localStorage.removeItem('inspectorName');
        localStorage.removeItem('userRole');
        localStorage.removeItem('ownClass');
        localStorage.removeItem('assignedRooms');
        localStorage.removeItem('managedClassRooms');
        localStorage.removeItem('userPermissions');
        localStorage.removeItem('allowedServices');
        localStorage.removeItem('isImpersonating');
        localStorage.removeItem('impersonatedUserId');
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

  if (storageHistoryBtn && storageModal) {
    storageHistoryBtn.onclick = (e) => {
      e.preventDefault();
      storageModal.classList.add('active');
      fetchGoogleDriveStorage();
    };
  }

  if (closeStorageModal && storageModal) {
    closeStorageModal.onclick = () => storageModal.classList.remove('active');
  }

  if (storageModal) {
    storageModal.onclick = (e) => {
      if (e.target === storageModal) storageModal.classList.remove('active');
    };
  }
});

// -------------------------------------------------------------
// จับคู่บริการ (services) + สิทธิ์ย่อยมาตรฐาน + สิทธิ์ที่เพิ่มเอง
// -------------------------------------------------------------
function getServiceEntriesWithPermissions() {
  const entries = [];
  const matchedModuleIds = new Set();

  if (cachedServicesList.length > 0) {
    cachedServicesList.forEach(svc => {
      const searchStr = `${svc.id || ''} ${svc.serviceKey || ''} ${svc.title || ''} ${svc.url || ''}`.toLowerCase();
      const matchedModule = SYSTEM_MODULES.find(m =>
        m.keywords.some(kw => searchStr.includes(kw.toLowerCase()))
      );

      if (matchedModule) matchedModuleIds.add(matchedModule.moduleId);

      const combinedPerms = [];
      const seenKeys = new Set();

      if (Array.isArray(svc.subPermissions) && svc.subPermissions.length > 0) {
        svc.subPermissions.forEach(sp => {
          if (sp && sp.key && !seenKeys.has(sp.key)) {
            seenKeys.add(sp.key);
            combinedPerms.push({
              key: sp.key,
              label: sp.label || sp.key,
              desc: sp.desc || `สิทธิ์การใช้งานภายใน ${svc.title || svc.id}`,
              defaultInspector: sp.defaultAllowed === true,
              isCustom: sp.isCustom === true
            });
          }
        });
      }

      if (matchedModule) {
        matchedModule.permissions.forEach(p => {
          if (!seenKeys.has(p.key)) {
            seenKeys.add(p.key);
            combinedPerms.push({ ...p });
          }
        });
      }

      customPermissionsList
        .filter(cp => cp.serviceId === svc.id || (matchedModule && cp.serviceId === matchedModule.moduleId))
        .forEach(cp => {
          if (!seenKeys.has(cp.key)) {
            seenKeys.add(cp.key);
            combinedPerms.push({
              key: cp.key,
              label: cp.label,
              desc: cp.desc || '',
              defaultInspector: cp.defaultInspector === true,
              isCustom: true
            });
          }
        });

      const rawIcon = svc.icon || '';
      const formattedIcon = rawIcon
        ? (rawIcon.includes('fa-solid') || rawIcon.includes('fa-regular') || rawIcon.includes('fa-brands') ? rawIcon : `fa-solid ${rawIcon}`)
        : (matchedModule?.icon || 'fa-solid fa-cubes');

      entries.push({
        serviceId: svc.id,
        moduleId: matchedModule?.moduleId || svc.id,
        title: svc.title || svc.id,
        desc: svc.desc || svc.description || '',
        icon: formattedIcon,
        requiredRole: svc.requiredRole || 'user',
        permissions: combinedPerms
      });
    });
  }

  if (cachedServicesList.length === 0) {
    SYSTEM_MODULES.forEach(mod => {
      if (!matchedModuleIds.has(mod.moduleId)) {
        const perms = mod.permissions.map(p => ({ ...p }));
        const seenKeys = new Set(perms.map(p => p.key));
        customPermissionsList
          .filter(cp => cp.serviceId === mod.moduleId)
          .forEach(cp => {
            if (!seenKeys.has(cp.key)) {
              seenKeys.add(cp.key);
              perms.push({
                key: cp.key,
                label: cp.label,
                desc: cp.desc || '',
                defaultInspector: cp.defaultInspector === true,
                isCustom: true
              });
            }
          });

        entries.push({
          serviceId: mod.moduleId,
          moduleId: mod.moduleId,
          title: mod.title,
          desc: '',
          icon: mod.icon,
          requiredRole: 'user',
          permissions: perms
        });
      }
    });
  }

  return entries;
}

function getAllPermissionDefinitions() {
  const map = new Map();
  getServiceEntriesWithPermissions().forEach(entry => {
    entry.permissions.forEach(p => map.set(p.key, { ...p }));
  });
  return Array.from(map.values());
}

function resolveUserPermissions(userObj) {
  const defs = getAllPermissionDefinitions();
  const role = userObj?.role || 'inspector';
  if (role === 'admin') {
    const allTrue = {};
    defs.forEach(p => { allTrue[p.key] = true; });
    return allTrue;
  }
  const saved = userObj?.permissions || {};
  const resolved = {};
  defs.forEach(p => {
    resolved[p.key] = typeof saved[p.key] === 'boolean' ? saved[p.key] : p.defaultInspector;
  });
  Object.keys(saved).forEach(k => {
    if (!(k in resolved) && typeof saved[k] === 'boolean') {
      resolved[k] = saved[k];
    }
  });
  return resolved;
}

function getEffectivePermissionTemplates() {
  const entries = getServiceEntriesWithPermissions();
  const allDefs = getAllPermissionDefinitions();

  if (permissionTemplatesList.length > 0) {
    return permissionTemplatesList;
  }

  return BUILTIN_PERMISSION_TEMPLATES.map(tpl => {
    const matchedServiceIds = entries
      .filter(e =>
        tpl.matchKeywords.includes(e.moduleId) ||
        tpl.matchKeywords.some(kw => `${e.serviceId} ${e.title}`.toLowerCase().includes(kw))
      )
      .map(e => e.serviceId);

    const permMap = {};
    allDefs.forEach(d => {
      permMap[d.key] = tpl.allowedPermKeys.includes(d.key);
    });

    return {
      id: tpl.id,
      name: tpl.name,
      color: tpl.color,
      isBuiltin: true,
      allowedServices: matchedServiceIds,
      permissions: permMap
    };
  });
}

// -------------------------------------------------------------
// Real-time Listeners สำหรับ Services และ Permission Config
// -------------------------------------------------------------
function listenToServicesRealtime() {
  if (unsubscribeServicesListener) unsubscribeServicesListener();
  unsubscribeServicesListener = onSnapshot(collection(db, "services"), (snapshot) => {
    const list = [];
    snapshot.forEach(docSnap => {
      list.push({ id: docSnap.id, ...docSnap.data() });
    });
    list.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    cachedServicesList = list;
    renderPermissionTemplatesUI();
    renderUsersTableFromCache();
  }, (err) => {
    console.warn("Listen services warning:", err);
  });
}

function listenToPermissionConfigRealtime() {
  if (unsubscribePermConfigListener) unsubscribePermConfigListener();
  unsubscribePermConfigListener = onSnapshot(doc(db, "settings", "permission_config"), (docSnap) => {
    if (docSnap.exists()) {
      const data = docSnap.data();
      permissionTemplatesList = Array.isArray(data.templates) ? data.templates : [];
      customPermissionsList = Array.isArray(data.customPermissions) ? data.customPermissions : [];
    } else {
      permissionTemplatesList = [];
      customPermissionsList = [];
    }
    renderPermissionTemplatesUI();
    renderUsersTableFromCache();
  }, (err) => {
    console.warn("Listen permission_config warning:", err);
  });
}

// -------------------------------------------------------------
// แสดงแถบกลุ่มสิทธิ์สำเร็จรูป (Templates) + ตัวเลือก Bulk Action
// -------------------------------------------------------------
function renderPermissionTemplatesUI() {
  const barEl = document.getElementById('permissionTemplatesBar');
  const bulkSelectEl = document.getElementById('bulkTemplateSelect');
  const templates = getEffectivePermissionTemplates();

  if (barEl) {
    barEl.innerHTML = templates.map(tpl => {
      const sysCount = Array.isArray(tpl.allowedServices) ? tpl.allowedServices.length : 0;
      const permCount = tpl.permissions ? Object.values(tpl.permissions).filter(Boolean).length : 0;
      const color = tpl.color || '#319795';

      return `
        <div class="perm-template-chip" style="border-color: ${color}55; background: ${color}14;">
          <div class="perm-template-chip-main" data-tpl-id="${escapeHtml(tpl.id)}" title="คลิกเพื่อแก้ไขกลุ่มสิทธิ์นี้">
            <span class="perm-template-dot" style="background: ${color}; box-shadow: 0 0 8px ${color};"></span>
            <div>
              <div class="perm-template-name">${escapeHtml(tpl.name)}</div>
              <div class="perm-template-meta">${sysCount} ระบบ • ${permCount} สิทธิ์ย่อย</div>
            </div>
          </div>
          <div class="perm-template-chip-btns">
            <button type="button" class="btn-edit-template" data-tpl-id="${escapeHtml(tpl.id)}" title="แก้ไขกลุ่มสิทธิ์">
              <i class="fa-solid fa-pen"></i>
            </button>
            <button type="button" class="btn-delete-template" data-tpl-id="${escapeHtml(tpl.id)}" data-tpl-name="${escapeHtml(tpl.name)}" title="ลบกลุ่มสิทธิ์">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');

    barEl.querySelectorAll('.perm-template-chip-main, .btn-edit-template').forEach(el => {
      el.onclick = () => {
        const tplId = el.dataset.tplId;
        openTemplateBuilderModal(tplId);
      };
    });

    barEl.querySelectorAll('.btn-delete-template').forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        await deletePermissionTemplate(btn.dataset.tplId, btn.dataset.tplName);
      };
    });
  }

  if (bulkSelectEl) {
    const currentVal = bulkSelectEl.value;
    bulkSelectEl.innerHTML = `<option value="">-- เลือกกลุ่มสิทธิ์ที่จะใช้ --</option>` +
      templates.map(t => `<option value="${escapeHtml(t.id)}">🛡️ ${escapeHtml(t.name)}</option>`).join('');
    if (currentVal) bulkSelectEl.value = currentVal;
  }
}

// -------------------------------------------------------------
// ผูก Event ปุ่มค้นหา, กรอง, Bulk Actions, สร้างกลุ่มสิทธิ์, เพิ่มสิทธิ์ใหม่
// -------------------------------------------------------------
function setupPermissionControlsEvents() {
  const searchInput = document.getElementById('userSearchInput');
  const statusFilter = document.getElementById('userStatusFilter');
  const selectAllCb = document.getElementById('selectAllUsersCheckbox');
  const clearBulkBtn = document.getElementById('clearBulkSelectionBtn');
  const applyBulkTplBtn = document.getElementById('applyBulkTemplateBtn');
  const bulkApproveBtn = document.getElementById('bulkApproveBtn');
  const openCreateTplBtn = document.getElementById('openCreateTemplateBtn');
  const openAddPermBtn = document.getElementById('openAddCustomPermBtn');

  if (searchInput) searchInput.oninput = () => renderUsersTableFromCache();
  if (statusFilter) statusFilter.onchange = () => renderUsersTableFromCache();

  if (selectAllCb) {
    selectAllCb.onchange = () => {
      const rowCbs = document.querySelectorAll('.user-row-select-cb');
      rowCbs.forEach(cb => {
        cb.checked = selectAllCb.checked;
        if (selectAllCb.checked) {
          selectedUserIdsSet.add(cb.dataset.userId);
        } else {
          selectedUserIdsSet.delete(cb.dataset.userId);
        }
      });
      updateBulkActionBarUI();
    };
  }

  if (clearBulkBtn) {
    clearBulkBtn.onclick = () => {
      selectedUserIdsSet.clear();
      document.querySelectorAll('.user-row-select-cb').forEach(cb => { cb.checked = false; });
      if (selectAllCb) selectAllCb.checked = false;
      updateBulkActionBarUI();
    };
  }

  if (applyBulkTplBtn) {
    applyBulkTplBtn.onclick = async () => {
      const tplId = document.getElementById('bulkTemplateSelect')?.value;
      if (!tplId) {
        await popupAlert('กรุณาเลือกกลุ่มสิทธิ์ที่ต้องการใช้ก่อนครับ', 'ยังไม่ได้เลือกกลุ่มสิทธิ์', 'warning');
        return;
      }
      const userIds = Array.from(selectedUserIdsSet);
      if (userIds.length === 0) return;

      const tpl = getEffectivePermissionTemplates().find(t => t.id === tplId);
      if (!tpl) return;

      const confirmed = await popupConfirm(
        `ต้องการใช้กลุ่มสิทธิ์ "${tpl.name}" กับผู้ใช้ที่เลือกทั้ง ${userIds.length} คน ใช่หรือไม่?`,
        'ยืนยันการกำหนดกลุ่มสิทธิ์หลายคน',
        'ยืนยันใช้งาน',
        false
      );
      if (!confirmed) return;

      if (globalLoader) globalLoader.classList.add('active');
      try {
        const batch = writeBatch(db);
        const assetSyncItems = [];
        userIds.forEach(uid => {
          batch.update(doc(db, "users", uid), {
            allowedServices: tpl.allowedServices || [],
            permissions: tpl.permissions || {},
            permissionTemplateName: tpl.name,
            updatedAt: serverTimestamp()
          });
          assetSyncItems.push({
            userId: uid,
            userName: cachedUsersMap[uid]?.name || '',
            canManageAssets: tpl.permissions?.canManageAssets === true
          });
        });
        await batch.commit();
        await syncAssetInventoryPermissionsDoc(assetSyncItems);
        selectedUserIdsSet.clear();
        updateBulkActionBarUI();
        await popupAlert(`กำหนดกลุ่มสิทธิ์ "${tpl.name}" ให้ผู้ใช้ ${userIds.length} คนเรียบร้อยแล้ว!`, 'กำหนดสิทธิ์สำเร็จ', 'success');
      } catch (err) {
        await popupAlert('เกิดข้อผิดพลาด: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
      } finally {
        if (globalLoader) globalLoader.classList.remove('active');
      }
    };
  }

  if (bulkApproveBtn) {
    bulkApproveBtn.onclick = async () => {
      const userIds = Array.from(selectedUserIdsSet);
      if (userIds.length === 0) return;

      const confirmed = await popupConfirm(
        `ต้องการอนุมัติสิทธิ์การเข้าใช้งานให้ผู้ใช้ที่เลือกทั้ง ${userIds.length} คน ใช่หรือไม่?`,
        'ยืนยันการอนุมัติหลายคน',
        'อนุมัติทั้งหมด',
        false
      );
      if (!confirmed) return;

      if (globalLoader) globalLoader.classList.add('active');
      try {
        const batch = writeBatch(db);
        userIds.forEach(uid => {
          batch.update(doc(db, "users", uid), { isApproved: true, updatedAt: serverTimestamp() });
        });
        await batch.commit();
        selectedUserIdsSet.clear();
        updateBulkActionBarUI();
        await popupAlert(`อนุมัติผู้ใช้ ${userIds.length} คนเรียบร้อยแล้ว!`, 'อนุมัติสำเร็จ', 'success');
      } catch (err) {
        await popupAlert('เกิดข้อผิดพลาด: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
      } finally {
        if (globalLoader) globalLoader.classList.remove('active');
      }
    };
  }

  if (openCreateTplBtn) {
    openCreateTplBtn.onclick = () => openTemplateBuilderModal(null);
  }

  if (openAddPermBtn) {
    openAddPermBtn.onclick = () => openAddCustomPermissionModal(null);
  }
}

function updateBulkActionBarUI() {
  const bar = document.getElementById('bulkActionBar');
  const countEl = document.getElementById('bulkSelectedCount');
  const count = selectedUserIdsSet.size;
  if (countEl) countEl.textContent = count;
  if (bar) {
    bar.style.display = count > 0 ? 'flex' : 'none';
  }
}

// -------------------------------------------------------------
// สร้าง Modal ทั้งหมด (ตั้งค่าสิทธิ์รายบุคคล + สร้างกลุ่มสิทธิ์ + เพิ่มสิทธิ์ใหม่ + ระงับบัญชี + ดูตัวอย่างสิทธิ์ + รีเซ็ตรหัสผ่าน)
// -------------------------------------------------------------
function injectAdminDynamicModals() {
  if (!document.getElementById('userPermissionsModal')) {
    const permModal = document.createElement('div');
    permModal.id = 'userPermissionsModal';
    permModal.className = 'admin-dynamic-backdrop';
    permModal.innerHTML = `
      <div class="admin-dynamic-dialog" style="max-width: 680px;">
        <div class="admin-dynamic-header">
          <h3>
            <i class="fa-solid fa-key" style="color: var(--primary-color, #319795);"></i>
            <span>กำหนดสิทธิ์การเข้าใช้งาน</span>
          </h3>
          <button id="closePermModalX" class="admin-dynamic-close">&times;</button>
        </div>

        <p style="font-size: 0.86rem; color: var(--text-muted); margin: 0 0 12px 0;">
          ผู้ใช้งาน: <strong id="permModalUserName" style="color: var(--text-heading);">-</strong>
          <span id="permModalAdminNotice" style="display: none; color: #f1c40f; font-size: 0.78rem; margin-left: 6px;">(บัญชี Admin มีสิทธิ์เข้าถึงทุกระบบโดยอัตโนมัติ)</span>
        </p>

        <!-- แถบเลือกใช้กลุ่มสิทธิ์ด่วน & คัดลอกสิทธิ์จากคนอื่น -->
        <div class="quick-apply-box">
          <div class="quick-apply-row">
            <div style="flex: 1; min-width: 210px;">
              <label class="quick-apply-label"><i class="fa-solid fa-wand-magic-sparkles" style="color: #38bdf8;"></i> ใช้กลุ่มสิทธิ์สำเร็จรูป (1 คลิก):</label>
              <div id="modalQuickTemplatesRow" style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px;"></div>
            </div>

            <div style="min-width: 210px;">
              <label class="quick-apply-label"><i class="fa-solid fa-copy" style="color: #c084fc;"></i> คัดลอกสิทธิ์จากผู้ใช้อื่น:</label>
              <select id="copyFromUserSelect" class="custom-input" style="margin-top: 6px; padding: 6px 10px; font-size: 0.82rem;">
                <option value="">-- เลือกต้นแบบผู้ใช้ --</option>
              </select>
            </div>
          </div>
        </div>

        <!-- ขั้นที่ 1: เลือกระบบที่มองเห็นและเข้าใช้งานได้ -->
        <div style="margin-bottom: 16px; padding: 14px; border-radius: 12px; background: rgba(56, 189, 248, 0.07); border: 1px solid rgba(56, 189, 248, 0.28);">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;">
            <div style="font-size: 0.9rem; font-weight: 600; color: #38bdf8; display: flex; align-items: center; gap: 6px;">
              <span style="background: #38bdf8; color: #0f172a; font-size: 0.72rem; padding: 2px 8px; border-radius: 999px; font-weight: 700;">ขั้นที่ 1</span>
              <span>เลือกระบบที่อนุญาตให้เข้าใช้งาน</span>
            </div>
            <div style="display: flex; gap: 6px;">
              <button type="button" id="enableAllSystemsBtn" class="mini-pill-btn info">เปิดทุกระบบ</button>
              <button type="button" id="disableAllSystemsBtn" class="mini-pill-btn muted">ปิดทุกระบบ</button>
            </div>
          </div>
          <div id="permStep1SystemsList" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px;"></div>
        </div>

        <!-- ขั้นที่ 2: กำหนดสิทธิ์ข้างในแต่ละระบบ -->
        <div style="margin-bottom: 16px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;">
            <div style="font-size: 0.9rem; font-weight: 600; color: #4fd1c5; display: flex; align-items: center; gap: 6px;">
              <span style="background: var(--primary-color, #319795); color: #fff; font-size: 0.72rem; padding: 2px 8px; border-radius: 999px; font-weight: 700;">ขั้นที่ 2</span>
              <span>กำหนดสิทธิ์ย่อยข้างในแต่ละระบบ</span>
            </div>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <button type="button" id="presetPermAllBtn" class="mini-pill-btn primary">เปิดทั้งหมดในระบบที่เลือก</button>
            </div>
          </div>
          <div id="permStep2ModulesList" style="display: flex; flex-direction: column; gap: 10px;"></div>
        </div>

        <div class="admin-dynamic-footer">
          <button type="button" id="cancelPermModalBtn" class="btn-modal-cancel">ยกเลิก</button>
          <button type="button" id="savePermModalBtn" class="btn-modal-save">
            <i class="fa-solid fa-floppy-disk"></i> บันทึกสิทธิ์ทั้งหมด
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(permModal);
  }

  if (!document.getElementById('templateBuilderModal')) {
    const tplModal = document.createElement('div');
    tplModal.id = 'templateBuilderModal';
    tplModal.className = 'admin-dynamic-backdrop';
    tplModal.innerHTML = `
      <div class="admin-dynamic-dialog" style="max-width: 660px;">
        <div class="admin-dynamic-header">
          <h3 id="tplBuilderModalTitle">
            <i class="fa-solid fa-layer-group" style="color: var(--primary-color);"></i>
            <span>สร้างกลุ่มสิทธิ์สำเร็จรูปใหม่</span>
          </h3>
          <button id="closeTplBuilderX" class="admin-dynamic-close">&times;</button>
        </div>

        <input type="hidden" id="editingTemplateId" value="">

        <div style="display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 14px;">
          <div style="flex: 2; min-width: 220px;">
            <label style="display: block; font-size: 0.84rem; color: var(--text-muted); margin-bottom: 5px;">ชื่อกลุ่มสิทธิ์ *</label>
            <input type="text" id="tplNameInput" class="custom-input" placeholder="เช่น ครูเวรประจำวัน / หัวหน้าหมวด / เจ้าหน้าที่ธุรการ">
          </div>
          <div style="min-width: 140px;">
            <label style="display: block; font-size: 0.84rem; color: var(--text-muted); margin-bottom: 5px;">สีป้ายกำกับ</label>
            <div style="display: flex; gap: 6px; align-items: center; height: 40px;">
              <input type="color" id="tplColorInput" value="#319795" style="width: 42px; height: 38px; border: none; border-radius: 8px; background: transparent; cursor: pointer;">
              <span style="font-size: 0.8rem; color: var(--text-muted);">เลือกสีป้าย</span>
            </div>
          </div>
        </div>

        <div style="margin-bottom: 14px; padding: 12px; border-radius: 10px; background: rgba(56, 189, 248, 0.07); border: 1px solid rgba(56, 189, 248, 0.25);">
          <div style="font-size: 0.88rem; font-weight: 600; color: #38bdf8; margin-bottom: 8px;">
            1. เลือกระบบที่กลุ่มสิทธิ์นี้เข้าใช้งานได้:
          </div>
          <div id="tplStep1SystemsList" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px;"></div>
        </div>

        <div style="margin-bottom: 16px;">
          <div style="font-size: 0.88rem; font-weight: 600; color: #4fd1c5; margin-bottom: 8px;">
            2. เลือกสิทธิ์ย่อยข้างในแต่ละระบบ:
          </div>
          <div id="tplStep2ModulesList" style="display: flex; flex-direction: column; gap: 10px;"></div>
        </div>

        <div class="admin-dynamic-footer">
          <button type="button" id="cancelTplBuilderBtn" class="btn-modal-cancel">ยกเลิก</button>
          <button type="button" id="saveTplBuilderBtn" class="btn-modal-save">
            <i class="fa-solid fa-floppy-disk"></i> บันทึกกลุ่มสิทธิ์
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(tplModal);
  }

  if (!document.getElementById('addCustomPermModal')) {
    const addPermModal = document.createElement('div');
    addPermModal.id = 'addCustomPermModal';
    addPermModal.className = 'admin-dynamic-backdrop';
    addPermModal.innerHTML = `
      <div class="admin-dynamic-dialog" style="max-width: 480px;">
        <div class="admin-dynamic-header">
          <h3>
            <i class="fa-solid fa-key" style="color: #38bdf8;"></i>
            <span>เพิ่มรายการสิทธิ์ใหม่เข้าระบบ</span>
          </h3>
          <button id="closeAddPermX" class="admin-dynamic-close">&times;</button>
        </div>

        <div style="display: flex; flex-direction: column; gap: 12px; margin-bottom: 16px;">
          <div>
            <label style="display: block; font-size: 0.84rem; color: var(--text-muted); margin-bottom: 5px;">เลือกระบบที่ต้องการเพิ่มสิทธิ์ *</label>
            <select id="customPermServiceSelect" class="custom-input"></select>
          </div>

          <div>
            <label style="display: block; font-size: 0.84rem; color: var(--text-muted); margin-bottom: 5px;">ชื่อสิทธิ์ใหม่ (ภาษาไทยเข้าใจง่าย) *</label>
            <input type="text" id="customPermLabelInput" class="custom-input" placeholder="เช่น อนุมัติรายการเบิก / แก้ไขข้อมูลย้อนหลัง">
          </div>

          <div>
            <label style="display: block; font-size: 0.84rem; color: var(--text-muted); margin-bottom: 5px;">คำอธิบายเพิ่มเติม (ถ้ามี)</label>
            <input type="text" id="customPermDescInput" class="custom-input" placeholder="เช่น อนุญาตให้กดอนุมัติรายการที่รอดำเนินการได้">
          </div>

          <div>
            <label style="display: block; font-size: 0.84rem; color: var(--text-muted); margin-bottom: 5px;">รหัสอ้างอิงสิทธิ์ (เว้นว่าง = สร้างอัตโนมัติ)</label>
            <input type="text" id="customPermKeyInput" class="custom-input" placeholder="เช่น canApproveRequest (ภาษาอังกฤษเท่านั้น)">
          </div>

          <label style="display: flex; align-items: center; gap: 8px; font-size: 0.85rem; color: var(--text-main); cursor: pointer; padding: 8px 10px; border-radius: 8px; background: var(--card-sub-bg); border: 1px solid var(--border-color);">
            <input type="checkbox" id="customPermDefaultCb" style="width: 16px; height: 16px; accent-color: var(--primary-color);">
            <span>เปิดสิทธิ์นี้ให้ผู้ตรวจทั่วไปเป็นค่าเริ่มต้น</span>
          </label>
        </div>

        <div class="admin-dynamic-footer">
          <button type="button" id="cancelAddPermBtn" class="btn-modal-cancel">ยกเลิก</button>
          <button type="button" id="saveAddPermBtn" class="btn-modal-save">
            <i class="fa-solid fa-plus"></i> เพิ่มสิทธิ์เข้าระบบ
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(addPermModal);
  }

  if (!document.getElementById('suspendUserModal')) {
    const suspModal = document.createElement('div');
    suspModal.id = 'suspendUserModal';
    suspModal.className = 'admin-dynamic-backdrop';
    suspModal.innerHTML = `
      <div class="admin-dynamic-dialog" style="max-width: 440px; border-color: #e53e3e;">
        <h3 style="margin: 0 0 8px 0; font-size: 1.05rem; color: #fc8181; display: flex; align-items: center; gap: 8px;">
          <i class="fa-solid fa-user-lock"></i>
          <span>ระงับบัญชีชั่วคราว</span>
        </h3>
        <p style="font-size: 0.85rem; color: var(--text-muted); margin: 0 0 12px 0; line-height: 1.5;">
          ต้องการระงับการใช้งานชั่วคราวของ <strong id="suspendTargetUserName" style="color: var(--text-heading);">-</strong> ใช่หรือไม่?<br>
          <small>ผู้ใช้จะไม่สามารถเข้าสู่ระบบได้ชั่วคราวจนกว่าแอดมินจะกดปลดระงับ</small>
        </p>

        <label style="display: block; font-size: 0.82rem; color: var(--text-muted); margin-bottom: 6px;">ระบุเหตุผลการระงับ:</label>
        <input type="text" id="suspendReasonInput" class="custom-input" placeholder="เช่น พักการปฏิบัติหน้าที่ชั่วคราว / รอตรวจสอบข้อมูล" style="margin-bottom: 16px;">

        <div class="admin-dynamic-footer">
          <button type="button" id="cancelSuspendBtn" class="btn-modal-cancel">ยกเลิก</button>
          <button type="button" id="confirmSuspendBtn" style="background: #e53e3e; color: #fff; border: none; padding: 8px 16px; border-radius: 10px; cursor: pointer; font-size: 0.85rem; font-weight: 500; font-family: inherit;">
            <i class="fa-solid fa-ban"></i> ยืนยันระงับชั่วคราว
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(suspModal);
  }

  if (!document.getElementById('resetPasswordModal')) {
    const resetModal = document.createElement('div');
    resetModal.id = 'resetPasswordModal';
    resetModal.className = 'admin-dynamic-backdrop';
    resetModal.innerHTML = `
      <div class="admin-dynamic-dialog" style="max-width: 470px; border-color: #38bdf8;">
        <div class="admin-dynamic-header">
          <h3>
            <i class="fa-solid fa-key" style="color: #38bdf8;"></i>
            <span>รีเซ็ตรหัสผ่านให้ผู้ใช้เปลี่ยนเอง</span>
          </h3>
          <button id="closeResetPwdModalX" class="admin-dynamic-close">&times;</button>
        </div>

        <p style="font-size: 0.86rem; color: var(--text-muted); margin: 0 0 12px 0; line-height: 1.5;">
          ผู้ใช้งาน: <strong id="resetPwdTargetName" style="color: var(--text-heading);">-</strong><br>
          อีเมล: <strong id="resetPwdTargetEmail" style="color: #38bdf8;">-</strong>
        </p>

        <div style="display: flex; flex-direction: column; gap: 10px; margin-bottom: 16px;">
          <label style="display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 10px; background: rgba(56, 189, 248, 0.08); border: 1px solid rgba(56, 189, 248, 0.3); cursor: pointer;">
            <input type="checkbox" id="resetPwdSendEmailCb" checked style="margin-top: 3px; width: 16px; height: 16px; accent-color: #38bdf8;">
            <div style="font-size: 0.83rem;">
              <strong style="color: var(--text-heading); display: block;">1. ส่งลิงก์รีเซ็ตรหัสผ่านไปที่อีเมลของผู้ใช้ทันที</strong>
              <span style="color: var(--text-muted); font-size: 0.76rem;">ผู้ใช้เปิดอีเมลแล้วกดลิงก์เพื่อตั้งรหัสผ่านใหม่ได้ด้วยตนเองทันที</span>
            </div>
          </label>

          <label style="display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 10px; background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.3); cursor: pointer;">
            <input type="checkbox" id="resetPwdForceLoginCb" checked style="margin-top: 3px; width: 16px; height: 16px; accent-color: #f59e0b;">
            <div style="font-size: 0.83rem;">
              <strong style="color: var(--text-heading); display: block;">2. บังคับเปลี่ยนรหัสผ่านเมื่อผู้ใช้เข้าสู่ระบบครั้งถัดไป</strong>
              <span style="color: var(--text-muted); font-size: 0.76rem;">เมื่อผู้ใช้ล็อกอินครั้งหน้า ระบบจะเด้งหน้าต่างให้เปลี่ยนรหัสผ่านใหม่ก่อนใช้งาน</span>
            </div>
          </label>
        </div>

        <div class="admin-dynamic-footer">
          <button type="button" id="cancelResetPwdBtn" class="btn-modal-cancel">ยกเลิก</button>
          <button type="button" id="confirmResetPwdBtn" class="btn-modal-save" style="background: linear-gradient(135deg, #0284c7 0%, #319795 100%);">
            <i class="fa-solid fa-paper-plane"></i> ยืนยันส่งรีเซ็ตรหัสผ่าน
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(resetModal);
  }

  if (!document.getElementById('previewUserCapabilityModal')) {
    const previewModal = document.createElement('div');
    previewModal.id = 'previewUserCapabilityModal';
    previewModal.className = 'admin-dynamic-backdrop';
    previewModal.innerHTML = `
      <div class="admin-dynamic-dialog" style="max-width: 660px; border-color: #a855f7;">
        <div class="admin-dynamic-header">
          <h3>
            <i class="fa-solid fa-eye" style="color: #c084fc;"></i>
            <span>ตรวจสอบสิทธิ์และดูตัวอย่างหน้าจอผู้ใช้</span>
          </h3>
          <button id="closePreviewCapModalX" class="admin-dynamic-close">&times;</button>
        </div>

        <div style="background: rgba(168, 85, 247, 0.12); border: 1px solid rgba(168, 85, 247, 0.35); border-radius: 12px; padding: 12px 14px; margin-bottom: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 8px;">
            <div>
              <div style="font-size: 0.96rem; font-weight: 600; color: var(--text-heading);" id="previewCapUserName">-</div>
              <div style="font-size: 0.8rem; color: var(--text-muted);" id="previewCapUserMeta">-</div>
            </div>
            <span style="background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.45); padding: 3px 10px; border-radius: 999px; font-size: 0.74rem; font-weight: 600;">
              <i class="fa-solid fa-shield-halved"></i> โหมดดูอย่างเดียว (ไม่ใช้บัญชีจริง)
            </span>
          </div>
          <div style="font-size: 0.82rem; color: var(--text-main); margin-top: 8px; padding-top: 8px; border-top: 1px dashed rgba(255,255,255,0.14);" id="previewCapRoomsInfo">
            ห้องที่ดูแล: -
          </div>
        </div>

        <div style="font-size: 0.86rem; font-weight: 600; color: var(--text-heading); margin-bottom: 8px;">
          สรุปรายการสิ่งที่บัญชีนี้ทำได้ / ทำไม่ได้ ในแต่ละระบบ:
        </div>

        <div id="previewCapModulesList" style="display: flex; flex-direction: column; gap: 10px; margin-bottom: 16px;"></div>

        <div class="admin-dynamic-footer" style="justify-content: space-between; flex-wrap: wrap;">
          <button type="button" id="cancelPreviewCapBtn" class="btn-modal-cancel">ปิดหน้าต่าง</button>
          <button type="button" id="launchPreviewPortalBtn" class="btn-modal-save" style="background: linear-gradient(135deg, #9333ea 0%, #6366f1 100%);">
            <i class="fa-solid fa-desktop"></i> เข้าดูหน้าหลักในฐานะผู้ใช้นี้
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(previewModal);
  }
}

// -------------------------------------------------------------
// เปิด Modal รีเซ็ตรหัสผ่านให้ผู้ใช้เปลี่ยนเอง
// -------------------------------------------------------------
function openResetPasswordModal(userId) {
  const userObj = cachedUsersMap[userId];
  if (!userObj) return;

  const modal = document.getElementById('resetPasswordModal');
  const nameEl = document.getElementById('resetPwdTargetName');
  const emailEl = document.getElementById('resetPwdTargetEmail');
  const sendEmailCb = document.getElementById('resetPwdSendEmailCb');
  const forceLoginCb = document.getElementById('resetPwdForceLoginCb');
  const closeX = document.getElementById('closeResetPwdModalX');
  const cancelBtn = document.getElementById('cancelResetPwdBtn');
  const confirmBtn = document.getElementById('confirmResetPwdBtn');

  if (!modal) return;

  const targetEmail = (userObj.email || '').trim();
  const targetName = userObj.name || targetEmail || 'ผู้ใช้งาน';

  nameEl.textContent = targetName;
  emailEl.textContent = targetEmail || '(ไม่มีข้อมูลอีเมลในระบบ)';

  if (!targetEmail) {
    sendEmailCb.checked = false;
    sendEmailCb.disabled = true;
  } else {
    sendEmailCb.disabled = false;
    sendEmailCb.checked = true;
  }
  forceLoginCb.checked = true;

  modal.style.display = 'flex';

  const closeModal = () => { modal.style.display = 'none'; };
  closeX.onclick = closeModal;
  cancelBtn.onclick = closeModal;

  confirmBtn.onclick = async () => {
    const shouldSendEmail = sendEmailCb.checked && Boolean(targetEmail);
    const shouldForceLogin = forceLoginCb.checked;

    if (!shouldSendEmail && !shouldForceLogin) {
      await popupAlert('กรุณาเลือกวิธีรีเซ็ตรหัสผ่านอย่างน้อย 1 ข้อครับ', 'ข้อมูลไม่ครบถ้วน', 'warning');
      return;
    }

    if (globalLoader) globalLoader.classList.add('active');
    try {
      const statusMessages = [];

      if (shouldSendEmail) {
        auth.languageCode = 'th';
        await sendPasswordResetEmail(auth, targetEmail);
        statusMessages.push(`• ส่งลิงก์เปลี่ยนรหัสผ่านไปที่อีเมล ${targetEmail} เรียบร้อยแล้ว`);
      }

      if (shouldForceLogin) {
        await updateDoc(doc(db, "users", userId), {
          forcePasswordReset: true,
          passwordResetRequestedAt: serverTimestamp(),
          passwordResetRequestedBy: localStorage.getItem('inspectorName') || 'ผู้ดูแลระบบ'
        });
        statusMessages.push(`• ตั้งค่าบังคับให้ "${targetName}" เปลี่ยนรหัสผ่านใหม่ทันทีเมื่อเข้าสู่ระบบครั้งถัดไป`);
      }

      modal.style.display = 'none';
      await popupAlert(statusMessages.join('\n'), 'ดำเนินการรีเซ็ตรหัสผ่านสำเร็จ!', 'success');
    } catch (err) {
      console.error("Reset password error:", err);
      await popupAlert(err.message || String(err), 'เกิดข้อผิดพลาดในการรีเซ็ตรหัสผ่าน', 'danger');
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  };
}

// -------------------------------------------------------------
// เปิด Modal สร้าง / แก้ไข กลุ่มสิทธิ์สำเร็จรูป (Template Builder)
// -------------------------------------------------------------
function openTemplateBuilderModal(templateId = null) {
  const modal = document.getElementById('templateBuilderModal');
  const titleEl = document.getElementById('tplBuilderModalTitle');
  const idInput = document.getElementById('editingTemplateId');
  const nameInput = document.getElementById('tplNameInput');
  const colorInput = document.getElementById('tplColorInput');
  const step1El = document.getElementById('tplStep1SystemsList');
  const step2El = document.getElementById('tplStep2ModulesList');
  const saveBtn = document.getElementById('saveTplBuilderBtn');
  const cancelBtn = document.getElementById('cancelTplBuilderBtn');
  const closeX = document.getElementById('closeTplBuilderX');

  if (!modal || !step1El || !step2El) return;

  const serviceEntries = getServiceEntriesWithPermissions();
  const existingTemplates = getEffectivePermissionTemplates();
  const targetTpl = templateId ? existingTemplates.find(t => t.id === templateId) : null;

  idInput.value = targetTpl ? targetTpl.id : '';
  nameInput.value = targetTpl ? targetTpl.name : '';
  colorInput.value = targetTpl ? (targetTpl.color || '#319795') : '#319795';
  titleEl.innerHTML = targetTpl
    ? `<i class="fa-solid fa-pen-to-square" style="color: var(--primary-color);"></i> <span>แก้ไขกลุ่มสิทธิ์: ${escapeHtml(targetTpl.name)}</span>`
    : `<i class="fa-solid fa-layer-group" style="color: var(--primary-color);"></i> <span>สร้างกลุ่มสิทธิ์สำเร็จรูปใหม่</span>`;

  const enabledSystems = {};
  const permsState = {};

  serviceEntries.forEach(entry => {
    enabledSystems[entry.serviceId] = targetTpl
      ? (Array.isArray(targetTpl.allowedServices) && targetTpl.allowedServices.includes(entry.serviceId))
      : false;
    entry.permissions.forEach(p => {
      permsState[p.key] = targetTpl && targetTpl.permissions
        ? (targetTpl.permissions[p.key] === true)
        : false;
    });
  });

  function renderBuilderSteps() {
    step1El.innerHTML = serviceEntries.map(entry => {
      const isOn = enabledSystems[entry.serviceId] === true;
      return `
        <label class="toggle-system-card ${isOn ? 'active' : ''}">
          <div style="display: flex; align-items: center; gap: 9px; min-width: 0;">
            <input type="checkbox" class="tpl-sys-cb" data-service-id="${escapeHtml(entry.serviceId)}" ${isOn ? 'checked' : ''} style="accent-color: #38bdf8; width: 16px; height: 16px;">
            <i class="${escapeHtml(entry.icon)}" style="color: ${isOn ? '#38bdf8' : 'var(--text-muted)'};"></i>
            <span style="font-size: 0.84rem; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(entry.title)}</span>
          </div>
        </label>
      `;
    }).join('');

    step1El.querySelectorAll('.tpl-sys-cb').forEach(cb => {
      cb.onchange = () => {
        enabledSystems[cb.dataset.serviceId] = cb.checked;
        renderBuilderSteps();
      };
    });

    step2El.innerHTML = serviceEntries.map(entry => {
      const isSysOn = enabledSystems[entry.serviceId] === true;
      const permsHtml = entry.permissions.length > 0
        ? entry.permissions.map(p => {
            const checked = isSysOn && (permsState[p.key] === true);
            return `
              <label class="perm-switch-row ${isSysOn ? '' : 'disabled'}">
                <div style="flex: 1;">
                  <div style="font-size: 0.83rem; font-weight: 500; color: var(--text-heading);">${escapeHtml(p.label)}</div>
                  ${p.desc ? `<div style="font-size: 0.72rem; color: var(--text-muted);">${escapeHtml(p.desc)}</div>` : ''}
                </div>
                <input type="checkbox" class="tpl-perm-cb modern-switch" data-key="${escapeHtml(p.key)}" ${checked ? 'checked' : ''} ${isSysOn ? '' : 'disabled'}>
              </label>
            `;
          }).join('')
        : `<div style="font-size: 0.78rem; color: var(--text-muted);">ระบบนี้ไม่มีสิทธิ์ย่อยเพิ่มเติม</div>`;

      return `
        <div class="module-perm-box ${isSysOn ? 'active' : 'inactive'}">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <strong style="font-size: 0.86rem; color: ${isSysOn ? 'var(--primary-color)' : 'var(--text-muted)'};">
              <i class="${escapeHtml(entry.icon)}"></i> ${escapeHtml(entry.title)}
            </strong>
            ${isSysOn ? `<button type="button" class="mini-pill-btn primary tpl-mod-all" data-service-id="${escapeHtml(entry.serviceId)}">เลือกทั้งหมด</button>` : `<span style="font-size: 0.72rem; color: var(--text-muted);">ปิดระบบนี้อยู่</span>`}
          </div>
          <div style="display: flex; flex-direction: column; gap: 6px;">${permsHtml}</div>
        </div>
      `;
    }).join('');

    step2El.querySelectorAll('.tpl-perm-cb').forEach(cb => {
      cb.onchange = () => { permsState[cb.dataset.key] = cb.checked; };
    });

    step2El.querySelectorAll('.tpl-mod-all').forEach(btn => {
      btn.onclick = () => {
        const entry = serviceEntries.find(e => e.serviceId === btn.dataset.serviceId);
        if (entry) {
          entry.permissions.forEach(p => { permsState[p.key] = true; });
          renderBuilderSteps();
        }
      };
    });
  }

  renderBuilderSteps();
  modal.style.display = 'flex';

  const closeModal = () => { modal.style.display = 'none'; };
  cancelBtn.onclick = closeModal;
  closeX.onclick = closeModal;

  saveBtn.onclick = async () => {
    const tplName = nameInput.value.trim();
    if (!tplName) {
      await popupAlert('กรุณากรอกชื่อกลุ่มสิทธิ์ก่อนบันทึกครับ', 'ข้อมูลไม่ครบถ้วน', 'warning');
      nameInput.focus();
      return;
    }

    const selectedServices = serviceEntries
      .filter(e => enabledSystems[e.serviceId] === true)
      .map(e => e.serviceId);

    const finalPerms = {};
    serviceEntries.forEach(e => {
      const sysOn = enabledSystems[e.serviceId] === true;
      e.permissions.forEach(p => {
        finalPerms[p.key] = sysOn ? (permsState[p.key] === true) : false;
      });
    });

    const newTplObj = {
      id: idInput.value || `tpl_${Date.now()}`,
      name: tplName,
      color: colorInput.value || '#319795',
      allowedServices: selectedServices,
      permissions: finalPerms
    };

    const baseList = [...getEffectivePermissionTemplates()];
    const idx = baseList.findIndex(t => t.id === newTplObj.id);
    if (idx >= 0) {
      baseList[idx] = newTplObj;
    } else {
      baseList.push(newTplObj);
    }

    if (globalLoader) globalLoader.classList.add('active');
    try {
      await setDoc(doc(db, "settings", "permission_config"), {
        templates: baseList,
        customPermissions: customPermissionsList,
        updatedAt: serverTimestamp()
      }, { merge: true });

      modal.style.display = 'none';
      await popupAlert(`บันทึกกลุ่มสิทธิ์ "${tplName}" เรียบร้อยแล้ว!`, 'บันทึกกลุ่มสิทธิ์สำเร็จ', 'success');
    } catch (err) {
      await popupAlert('เกิดข้อผิดพลาดในการบันทึกกลุ่มสิทธิ์: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  };
}

async function deletePermissionTemplate(tplId, tplName) {
  const confirmed = await popupConfirm(
    `ต้องการลบกลุ่มสิทธิ์ "${tplName}" ใช่หรือไม่?`,
    'ยืนยันการลบกลุ่มสิทธิ์',
    'ลบกลุ่มสิทธิ์',
    true
  );
  if (!confirmed) return;

  const updatedList = getEffectivePermissionTemplates().filter(t => t.id !== tplId);
  if (globalLoader) globalLoader.classList.add('active');
  try {
    await setDoc(doc(db, "settings", "permission_config"), {
      templates: updatedList,
      customPermissions: customPermissionsList,
      updatedAt: serverTimestamp()
    }, { merge: true });
    await popupAlert(`ลบกลุ่มสิทธิ์ "${tplName}" เรียบร้อยแล้ว`, 'ลบกลุ่มสิทธิ์สำเร็จ', 'success');
  } catch (err) {
    await popupAlert('เกิดข้อผิดพลาด: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

// -------------------------------------------------------------
// เปิด Modal เพิ่มรายการสิทธิ์ใหม่เข้าระบบ (Quick Add Custom Permission)
// -------------------------------------------------------------
function openAddCustomPermissionModal(preselectServiceId = null, onAddedCallback = null) {
  const modal = document.getElementById('addCustomPermModal');
  const serviceSelect = document.getElementById('customPermServiceSelect');
  const labelInput = document.getElementById('customPermLabelInput');
  const descInput = document.getElementById('customPermDescInput');
  const keyInput = document.getElementById('customPermKeyInput');
  const defaultCb = document.getElementById('customPermDefaultCb');
  const saveBtn = document.getElementById('saveAddPermBtn');
  const cancelBtn = document.getElementById('cancelAddPermBtn');
  const closeX = document.getElementById('closeAddPermX');

  if (!modal || !serviceSelect) return;

  const entries = getServiceEntriesWithPermissions();
  serviceSelect.innerHTML = entries
    .map(e => `<option value="${escapeHtml(e.serviceId)}">${escapeHtml(e.title)}</option>`)
    .join('');

  if (preselectServiceId) {
    serviceSelect.value = preselectServiceId;
  }

  labelInput.value = '';
  descInput.value = '';
  keyInput.value = '';
  defaultCb.checked = false;
  modal.style.display = 'flex';
  setTimeout(() => labelInput.focus(), 100);

  const closeModal = () => { modal.style.display = 'none'; };
  cancelBtn.onclick = closeModal;
  closeX.onclick = closeModal;

  saveBtn.onclick = async () => {
    const serviceId = serviceSelect.value;
    const label = labelInput.value.trim();
    const desc = descInput.value.trim();
    const rawKey = keyInput.value.trim().replace(/[^a-zA-Z0-9_]/g, '');
    const defaultInspector = defaultCb.checked;

    if (!label) {
      await popupAlert('กรุณากรอกชื่อสิทธิ์ใหม่ก่อนบันทึกครับ', 'ข้อมูลไม่ครบถ้วน', 'warning');
      labelInput.focus();
      return;
    }

    const permKey = rawKey || `perm_${Date.now().toString(36)}`;
    const newPermObj = {
      serviceId,
      key: permKey,
      label,
      desc: desc || 'สิทธิ์เพิ่มเติมที่กำหนดโดยผู้ดูแลระบบ',
      defaultInspector,
      isCustom: true
    };

    if (globalLoader) globalLoader.classList.add('active');
    try {
      const nextCustomPerms = [...customPermissionsList.filter(p => p.key !== permKey), newPermObj];
      await setDoc(doc(db, "settings", "permission_config"), {
        templates: getEffectivePermissionTemplates(),
        customPermissions: nextCustomPerms,
        updatedAt: serverTimestamp()
      }, { merge: true });

      const matchedSvc = cachedServicesList.find(s => s.id === serviceId);
      if (matchedSvc) {
        const existingSubs = Array.isArray(matchedSvc.subPermissions) ? matchedSvc.subPermissions : [];
        const updatedSubs = [
          ...existingSubs.filter(sp => sp.key !== permKey),
          { key: permKey, label, desc: newPermObj.desc, defaultAllowed: defaultInspector, isCustom: true }
        ];
        await updateDoc(doc(db, "services", serviceId), { subPermissions: updatedSubs });
      }

      modal.style.display = 'none';
      await popupAlert(`เพิ่มสิทธิ์ "${label}" เข้าสู่ระบบเรียบร้อยแล้ว!`, 'เพิ่มสิทธิ์สำเร็จ', 'success');
      if (typeof onAddedCallback === 'function') {
        onAddedCallback(newPermObj);
      }
    } catch (err) {
      await popupAlert('เกิดข้อผิดพลาดในการเพิ่มสิทธิ์: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  };
}

function setupTabNavigation() {
  const tabUsersBtn = document.getElementById('tabUsersBtn');
  const usersTabSection = document.getElementById('usersTabSection');

  if (tabUsersBtn && usersTabSection) {
    tabUsersBtn.onclick = () => {
      tabUsersBtn.classList.add('active');
      if (tabConfigBtn) tabConfigBtn.classList.remove('active');
      usersTabSection.style.display = 'block';
      if (configTabSection) configTabSection.style.display = 'none';
    };
  }

  if (tabConfigBtn && configTabSection) {
    tabConfigBtn.onclick = () => {
      tabConfigBtn.classList.add('active');
      if (tabUsersBtn) tabUsersBtn.classList.remove('active');
      configTabSection.style.display = 'block';
      if (usersTabSection) usersTabSection.style.display = 'none';
      loadGlobalConfig();
      loadMasterRooms();
    };
  }
}

function setupUserInfo() {
  const updateAdminHeaderName = (nameOverride) => {
    const inspectorName = nameOverride || localStorage.getItem('inspectorName');
    if (adminUserName) {
      adminUserName.textContent = inspectorName ? `${inspectorName} (กดเพื่อออก)` : `ผู้ดูแลระบบ (กดเพื่อออก)`;
    }
  };

  updateAdminHeaderName();

  window.addEventListener('appProfileUpdated', (e) => {
    updateAdminHeaderName(e.detail?.name);
  });

  window.addEventListener('storage', (e) => {
    if (e.key === 'inspectorName') {
      updateAdminHeaderName(e.newValue);
    }
  });
}

function initTheme() {
  const savedTheme = localStorage.getItem('appTheme') || 'dark';
  if (savedTheme === 'dark') document.body.classList.add('dark-mode');
  const savedColor = localStorage.getItem('appPrimaryColor') || '#319795';
  document.documentElement.style.setProperty('--primary-color', savedColor);
}

// -------------------------------------------------------------
// 3. Global Config & Master Rooms System
// -------------------------------------------------------------
async function loadGlobalConfig() {
  try {
    const docSnap = await getDoc(doc(db, "settings", "global_config"));
    if (docSnap.exists()) {
      const data = docSnap.data();
      if (globalTermInput) globalTermInput.value = data.term || "1";
      if (globalYearInput) globalYearInput.value = data.year || (new Date().getFullYear() + 543);
    } else {
      if (globalYearInput && !globalYearInput.value) {
        globalYearInput.value = new Date().getFullYear() + 543;
      }
    }
  } catch (err) {
    console.error("Error loading global config:", err);
  }
}

async function saveGlobalConfig() {
  const term = globalTermInput ? globalTermInput.value : "1";
  const year = globalYearInput ? globalYearInput.value.trim() : "";
  if (!year) {
    await popupAlert("กรุณากรอกปีการศึกษา", "ข้อมูลไม่ครบถ้วน", "warning");
    return;
  }

  if (globalLoader) globalLoader.classList.add('active');
  try {
    await setDoc(doc(db, "settings", "global_config"), {
      term: term,
      year: year,
      updatedAt: serverTimestamp()
    }, { merge: true });
    await popupAlert(`ภาคเรียนที่ ${term} ปีการศึกษา ${year}`, "บันทึกข้อมูลส่วนกลางสำเร็จ!", "success");
  } catch (err) {
    await popupAlert("เกิดข้อผิดพลาดในการบันทึกข้อมูลส่วนกลาง: " + err.message, "เกิดข้อผิดพลาด", "danger");
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

function formatTeacherShortNameAdmin(rawName) {
  if (!rawName) return '';
  let clean = String(rawName).trim();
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

function buildPeriodTimeMaskAdmin(digits) {
  const cleanDigits = (digits || '').replace(/\D/g, '').substring(0, 8);
  if (cleanDigits.length === 0) return '';

  let formatted = cleanDigits.substring(0, 2);
  if (cleanDigits.length >= 2) formatted += ':' + cleanDigits.substring(2, 4);
  if (cleanDigits.length >= 4) formatted += ' - ' + cleanDigits.substring(4, 6);
  if (cleanDigits.length >= 6) formatted += ':' + cleanDigits.substring(6, 8);
  if (cleanDigits.length === 8) formatted += ' น.';
  return formatted;
}

function formatPeriodTimeAdmin(rawVal) {
  if (!rawVal) return '';
  const trimmed = String(rawVal).trim();
  if (!trimmed || trimmed === 'ไม่ระบุ') return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 8) {
    const h1 = parseInt(digits.substring(0, 2), 10);
    const m1 = parseInt(digits.substring(2, 4), 10);
    const h2 = parseInt(digits.substring(4, 6), 10);
    const m2 = parseInt(digits.substring(6, 8), 10);
    if (h1 <= 23 && m1 <= 59 && h2 <= 23 && m2 <= 59) {
      return buildPeriodTimeMaskAdmin(digits);
    }
  }
  return trimmed;
}

async function loadMasterSchedulePresets() {
  try {
    const [tSnap, sSnap, cSnap, pSnap] = await Promise.all([
      getDoc(doc(db, "settings", "teacher_presets")),
      getDoc(doc(db, "settings", "subject_presets")),
      getDoc(doc(db, "settings", "class_group_presets")),
      getDoc(doc(db, "settings", "period_time_presets"))
    ]);

    const teachersSet = new Set(tSnap.exists() && Array.isArray(tSnap.data().teachers) ? tSnap.data().teachers : []);
    const subjectsSet = new Set(sSnap.exists() && Array.isArray(sSnap.data().subjects) ? sSnap.data().subjects : []);
    const classSet = new Set(cSnap.exists() && Array.isArray(cSnap.data().classGroups) ? cSnap.data().classGroups : []);
    const timesSet = new Set(pSnap.exists() && Array.isArray(pSnap.data().periodTimes) ? pSnap.data().periodTimes : []);

    Object.values(cachedUsersMap || {}).forEach(u => {
      if (u && u.isApproved !== false && u.name) {
        const shortName = formatTeacherShortNameAdmin(u.name);
        if (shortName) teachersSet.add(shortName);
      }
    });

    Object.values(masterRoomsData || {}).forEach(room => {
      if (room?.schedules && typeof room.schedules === 'object') {
        Object.values(room.schedules).forEach(s => {
          if (s?.teacher && s.teacher !== 'ไม่ระบุ') teachersSet.add(s.teacher);
          if (s?.subject && s.subject !== 'ไม่ระบุ') subjectsSet.add(s.subject);
          if (s?.classGroup && s.classGroup !== 'ไม่ระบุ') classSet.add(s.classGroup);
          if (s?.periodTime && s.periodTime !== 'ไม่ระบุ') timesSet.add(s.periodTime);
        });
      }
    });

    masterPresetsData = {
      teachers: Array.from(teachersSet),
      subjects: Array.from(subjectsSet),
      classGroups: Array.from(classSet),
      periodTimes: Array.from(timesSet)
    };

    const fillDatalist = (elId, items) => {
      const el = document.getElementById(elId);
      if (el) {
        el.innerHTML = items.map(v => `<option value="${escapeHtml(v)}"></option>`).join('');
      }
    };

    fillDatalist('masterTeacherDatalist', masterPresetsData.teachers);
    fillDatalist('masterSubjectDatalist', masterPresetsData.subjects);
    fillDatalist('masterClassGroupDatalist', masterPresetsData.classGroups);
    fillDatalist('masterPeriodTimeDatalist', masterPresetsData.periodTimes);
  } catch (err) {
    console.warn("Load master schedule presets warning:", err);
  }
}

async function loadMasterRooms() {
  try {
    const templateDoc = await getDoc(doc(db, "settings", "room_template"));
    masterRoomsData = (templateDoc.exists() && templateDoc.data().rooms) ? templateDoc.data().rooms : {};
    await loadMasterSchedulePresets();
    renderMasterRooms();
  } catch (err) {
    const tbody = document.getElementById('adminMasterRoomTableBody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color:#e53e3e; padding:18px;">เกิดข้อผิดพลาดในการดึงข้อมูลห้องเรียน</td></tr>`;
    }
  }
}

function renderMasterRooms() {
  const tbody = document.getElementById('adminMasterRoomTableBody');
  if (!tbody) return;

  const searchKeyword = (document.getElementById('masterRoomSearchInput')?.value || '').trim().toLowerCase();

  const roomIds = Object.keys(masterRoomsData).sort((a, b) => {
    const nameA = masterRoomsData[a]?.name || '';
    const nameB = masterRoomsData[b]?.name || '';
    const numA = parseInt((nameA.match(/\d+/) || [0])[0], 10);
    const numB = parseInt((nameB.match(/\d+/) || [0])[0], 10);
    if (numA !== numB) return numA - numB;
    return nameA.localeCompare(nameB, 'th');
  }).filter(id => {
    if (!searchKeyword) return true;
    const room = masterRoomsData[id] || {};
    const sched = room.schedules?.[activeMasterScheduleDay] || {};
    const combined = `${room.name || id} ${sched.teacher || ''} ${sched.subject || ''} ${sched.classGroup || ''} ${sched.periodTime || ''}`.toLowerCase();
    return combined.includes(searchKeyword);
  });

  if (roomIds.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="table-loading-text">ไม่พบรายการห้องเรียนในระบบ</td></tr>`;
    return;
  }

  tbody.innerHTML = roomIds.map(id => {
    const rawName = masterRoomsData[id]?.name || id;
    const displayRoomName = rawName.startsWith("ห้อง") ? rawName : `ห้อง ${rawName}`;
    const sched = masterRoomsData[id]?.schedules?.[activeMasterScheduleDay] || {};

    const teacherVal = (sched.teacher && sched.teacher !== 'ไม่ระบุ') ? sched.teacher : '';
    const subjectVal = (sched.subject && sched.subject !== 'ไม่ระบุ') ? sched.subject : '';
    const classVal = (sched.classGroup && sched.classGroup !== 'ไม่ระบุ') ? sched.classGroup : '';
    const timeVal = (sched.periodTime && sched.periodTime !== 'ไม่ระบุ') ? sched.periodTime : '';

    return `
      <tr data-room-row="${id}">
        <td>
          <span class="room-code-pill">
            <i class="fa-solid fa-door-closed"></i>
            ${escapeHtml(displayRoomName)}
          </span>
        </td>
        <td>
          <input type="text" class="schedule-table-input" data-id="${id}" data-field="teacher" list="masterTeacherDatalist" placeholder="เช่น อ.สมชาย" value="${escapeHtml(teacherVal)}">
        </td>
        <td>
          <input type="text" class="schedule-table-input" data-id="${id}" data-field="subject" list="masterSubjectDatalist" placeholder="เช่น คอมพิวเตอร์" value="${escapeHtml(subjectVal)}">
        </td>
        <td>
          <input type="text" class="schedule-table-input" data-id="${id}" data-field="classGroup" list="masterClassGroupDatalist" placeholder="เช่น ปวช.1/1" value="${escapeHtml(classVal)}">
        </td>
        <td>
          <input type="text" class="schedule-table-input" data-id="${id}" data-field="periodTime" list="masterPeriodTimeDatalist" placeholder="เช่น 08301030" value="${escapeHtml(timeVal)}">
        </td>
        <td style="text-align: center;">
          <div style="display: inline-flex; gap: 5px; align-items: center;">
            <button type="button" class="btn-action-sm btn-approve save-row-schedule-btn" data-id="${id}" data-name="${escapeHtml(displayRoomName)}" title="บันทึกเฉพาะห้องนี้">
              <i class="fa-solid fa-floppy-disk"></i>
            </button>
            <button type="button" class="btn-action-sm btn-demote clear-row-schedule-btn" data-id="${id}" data-name="${escapeHtml(displayRoomName)}" title="ล้างข้อมูลตารางวันนี้ของห้องนี้">
              <i class="fa-solid fa-eraser"></i>
            </button>
            <button type="button" class="btn-action-sm btn-delete delete-master-room-btn" data-id="${id}" data-name="${escapeHtml(displayRoomName)}" title="ลบห้องนี้ออกจากระบบส่วนกลาง">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.schedule-table-input').forEach(input => {
    input.oninput = () => {
      const rId = input.dataset.id;
      const field = input.dataset.field;
      if (!masterRoomsData[rId]) return;
      if (!masterRoomsData[rId].schedules) masterRoomsData[rId].schedules = {};
      if (!masterRoomsData[rId].schedules[activeMasterScheduleDay]) {
        masterRoomsData[rId].schedules[activeMasterScheduleDay] = {
          teacher: 'ไม่ระบุ',
          subject: 'ไม่ระบุ',
          classGroup: 'ไม่ระบุ',
          periodTime: 'ไม่ระบุ'
        };
      }

      if (field === 'periodTime') {
        const digitsOnly = input.value.replace(/\D/g, '');
        if (/^\d{8}$/.test(digitsOnly) && !input.value.includes('น.')) {
          input.value = buildPeriodTimeMaskAdmin(digitsOnly);
        }
      }

      const cleanVal = input.value.trim();
      masterRoomsData[rId].schedules[activeMasterScheduleDay][field] = cleanVal || 'ไม่ระบุ';
    };

    input.onblur = () => {
      const rId = input.dataset.id;
      const field = input.dataset.field;
      let val = input.value.trim();

      if (field === 'teacher' && val) {
        val = formatTeacherShortNameAdmin(val);
        input.value = val;
      } else if (field === 'periodTime' && val) {
        val = formatPeriodTimeAdmin(val);
        input.value = val;
      }

      if (masterRoomsData[rId]?.schedules?.[activeMasterScheduleDay]) {
        masterRoomsData[rId].schedules[activeMasterScheduleDay][field] = val || 'ไม่ระบุ';
      }
    };
  });

  tbody.querySelectorAll('.save-row-schedule-btn').forEach(btn => {
    btn.onclick = () => saveMasterSchedulesToFirestore(btn.dataset.id, btn.dataset.name);
  });

  tbody.querySelectorAll('.clear-row-schedule-btn').forEach(btn => {
    btn.onclick = async () => {
      const rId = btn.dataset.id;
      const rName = btn.dataset.name;
      const confirmed = await popupConfirm(
        `ต้องการล้างข้อมูลตารางเรียน${SCHEDULE_DAY_LABELS[activeMasterScheduleDay]}ของ "${rName}" ใช่หรือไม่?`,
        'ยืนยันการล้างข้อมูลตาราง',
        'ล้างข้อมูล',
        true
      );
      if (!confirmed) return;

      if (!masterRoomsData[rId].schedules) masterRoomsData[rId].schedules = {};
      masterRoomsData[rId].schedules[activeMasterScheduleDay] = {
        teacher: 'ไม่ระบุ',
        subject: 'ไม่ระบุ',
        classGroup: 'ไม่ระบุ',
        periodTime: 'ไม่ระบุ'
      };
      renderMasterRooms();
      await saveMasterSchedulesToFirestore(rId, rName);
    };
  });

  tbody.querySelectorAll('.delete-master-room-btn').forEach(btn => {
    btn.onclick = () => handleAdminDeleteRoom(btn.getAttribute('data-id'), btn.getAttribute('data-name'));
  });
}

async function saveMasterSchedulesToFirestore(specificRoomId = null, specificRoomName = '') {
  if (globalLoader) globalLoader.classList.add('active');
  try {
    const nextTeachers = new Set(masterPresetsData.teachers);
    const nextSubjects = new Set(masterPresetsData.subjects);
    const nextClasses = new Set(masterPresetsData.classGroups);
    const nextTimes = new Set(masterPresetsData.periodTimes);

    Object.values(masterRoomsData).forEach(room => {
      if (!room.schedules) room.schedules = {};
      Object.values(room.schedules).forEach(s => {
        if (s?.teacher && s.teacher !== 'ไม่ระบุ') nextTeachers.add(s.teacher);
        if (s?.subject && s.subject !== 'ไม่ระบุ') nextSubjects.add(s.subject);
        if (s?.classGroup && s.classGroup !== 'ไม่ระบุ') nextClasses.add(s.classGroup);
        if (s?.periodTime && s.periodTime !== 'ไม่ระบุ') nextTimes.add(s.periodTime);
      });
    });

    await Promise.all([
      setDoc(doc(db, "settings", "room_template"), {
        rooms: masterRoomsData,
        updatedAt: serverTimestamp()
      }, { merge: true }),
      setDoc(doc(db, "settings", "teacher_presets"), { teachers: Array.from(nextTeachers), updatedAt: serverTimestamp() }, { merge: true }),
      setDoc(doc(db, "settings", "subject_presets"), { subjects: Array.from(nextSubjects), updatedAt: serverTimestamp() }, { merge: true }),
      setDoc(doc(db, "settings", "class_group_presets"), { classGroups: Array.from(nextClasses), updatedAt: serverTimestamp() }, { merge: true }),
      setDoc(doc(db, "settings", "period_time_presets"), { periodTimes: Array.from(nextTimes), updatedAt: serverTimestamp() }, { merge: true })
    ]);

    await loadMasterSchedulePresets();
    const msg = specificRoomId
      ? `บันทึกตารางเรียน${SCHEDULE_DAY_LABELS[activeMasterScheduleDay]}ของ "${specificRoomName}" เรียบร้อยแล้ว!`
      : `บันทึกข้อมูลห้องเรียนและตารางเรียนทั้งหมด (${SCHEDULE_DAY_LABELS[activeMasterScheduleDay]}) เรียบร้อยแล้ว!`;
    await popupAlert(msg, "บันทึกตารางเรียนสำเร็จ", "success");
  } catch (err) {
    await popupAlert("เกิดข้อผิดพลาดในการบันทึกตารางเรียน: " + err.message, "เกิดข้อผิดพลาด", "danger");
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

async function handleCopyDaySchedule() {
  const sourceLabel = SCHEDULE_DAY_LABELS[activeMasterScheduleDay];
  const confirmed = await popupConfirm(
    `ต้องการคัดลอกข้อมูลตารางเรียนของ "${sourceLabel}" ไปยังวันจันทร์–วันศุกร์ทั้งหมด ใช่หรือไม่?`,
    'คัดลอกตารางเรียนทั้งสัปดาห์',
    'คัดลอกไปทุกวัน',
    false
  );
  if (!confirmed) return;

  const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri'];
  Object.keys(masterRoomsData).forEach(roomId => {
    const room = masterRoomsData[roomId];
    if (!room.schedules) room.schedules = {};
    const sourceSched = room.schedules[activeMasterScheduleDay] || {
      teacher: 'ไม่ระบุ',
      subject: 'ไม่ระบุ',
      classGroup: 'ไม่ระบุ',
      periodTime: 'ไม่ระบุ'
    };

    weekdays.forEach(dayKey => {
      if (dayKey !== activeMasterScheduleDay) {
        room.schedules[dayKey] = { ...sourceSched };
      }
    });
  });

  await saveMasterSchedulesToFirestore(null);
}

async function handleAdminAddRoom() {
  if (!adminAddRoomInput) return;
  const rawVal = adminAddRoomInput.value.trim();
  if (!rawVal) {
    await popupAlert("กรุณากรอกรหัสห้องเรียนก่อนกดเพิ่มครับ (เช่น 232, L234)", "ยังไม่ได้กรอกรหัสห้อง", "warning");
    return;
  }

  const roomNameFormatted = rawVal.startsWith("ห้อง") ? rawVal : `ห้อง ${rawVal}`;
  if (Object.values(masterRoomsData).some(r => r.name === roomNameFormatted)) {
    await popupAlert(`ห้อง "${roomNameFormatted}" มีอยู่ในระบบแล้วครับ`, "ข้อมูลซ้ำ", "warning");
    return;
  }

  if (globalLoader) globalLoader.classList.add('active');
  try {
    const newRoomId = `room_${Date.now()}`;
    masterRoomsData[newRoomId] = {
      id: newRoomId,
      name: roomNameFormatted,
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

    await setDoc(doc(db, "settings", "room_template"), { rooms: masterRoomsData, updatedAt: serverTimestamp() }, { merge: true });
    adminAddRoomInput.value = '';
    renderMasterRooms();
    await popupAlert(`เพิ่ม "${roomNameFormatted}" เข้าสู่ระบบส่วนกลางเรียบร้อยแล้ว สามารถกรอกตารางเรียนในตารางได้ทันที!`, "เพิ่มห้องเรียนสำเร็จ", "success");
  } catch (err) {
    await popupAlert("เกิดข้อผิดพลาดในการเพิ่มห้องเรียน: " + err.message, "เกิดข้อผิดพลาด", "danger");
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

function handleAdminDeleteRoom(roomId, roomName) {
  const requiredCode = roomName.replace(/^ห้อง\s*/, '').trim().toUpperCase();
  const modal = document.getElementById('deleteRoomModal');
  const descEl = document.getElementById('deleteRoomModalDesc');
  const targetCodeEl = document.getElementById('targetRoomCode');
  const inputEl = document.getElementById('confirmRoomCodeInput');
  const errorEl = document.getElementById('deleteRoomInputError');
  const cancelBtn = document.getElementById('cancelDeleteRoomBtn');
  const submitBtn = document.getElementById('submitDeleteRoomBtn');

  if (!modal || !inputEl) return;

  descEl.textContent = `การลบ "${roomName}" จะนำห้องนี้ออกจากแม่แบบต้นแบบของระบบส่วนกลางอย่างถาวร`;
  targetCodeEl.textContent = requiredCode;
  inputEl.value = '';
  errorEl.textContent = '';
  modal.style.display = 'flex';
  setTimeout(() => inputEl.focus(), 100);

  cancelBtn.onclick = () => { modal.style.display = 'none'; };
  submitBtn.onclick = () => {
    const cleanInput = inputEl.value.trim().toUpperCase();
    if (cleanInput !== requiredCode) {
      errorEl.textContent = `รหัสไม่ถูกต้อง! ต้องพิมพ์ "${requiredCode}" เท่านั้น`;
      inputEl.focus();
      return;
    }
    modal.style.display = 'none';
    executeDeleteMasterRoom(roomId, roomName);
  };
}

async function executeDeleteMasterRoom(roomId, roomName) {
  if (globalLoader) globalLoader.classList.add('active');
  try {
    delete masterRoomsData[roomId];
    await setDoc(doc(db, "settings", "room_template"), { rooms: { [roomId]: deleteField() } }, { merge: true });
    renderMasterRooms();
    await popupAlert(`ลบ "${roomName}" ออกจากระบบส่วนกลางเรียบร้อยแล้ว!`, "ลบห้องเรียนสำเร็จ", "success");
  } catch (err) {
    await popupAlert("เกิดข้อผิดพลาดในการลบห้องเรียน: " + err.message, "เกิดข้อผิดพลาด", "danger");
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

// -------------------------------------------------------------
// 4. User Management & Easy Permission Controls
// -------------------------------------------------------------
async function fetchGoogleDriveStorage() {
  const totalStorageEl = document.getElementById('totalStorage');
  const usedStorageEl = document.getElementById('usedStorage');
  const freeStorageEl = document.getElementById('freeStorage');
  const progressBar = document.getElementById('storageProgressBar');

  if (totalStorageEl) totalStorageEl.innerText = "กำลังคำนวณ...";
  if (usedStorageEl) usedStorageEl.innerText = "กำลังคำนวณ...";
  if (freeStorageEl) freeStorageEl.innerText = "กำลังคำนวณ...";

  try {
    const response = await fetch(GOOGLE_APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "getStorage" })
    });

    const res = await response.json();
    if (res.status === "success") {
      const usedBytes = res.usedBytes || 0;
      const limitBytes = res.limitBytes || (15 * 1024 * 1024 * 1024);
      const freeBytes = Math.max(0, limitBytes - usedBytes);
      const usedPercentage = ((usedBytes / limitBytes) * 100).toFixed(1);

      if (totalStorageEl) totalStorageEl.innerText = `${(limitBytes / (1024 ** 3)).toFixed(2)} GB`;
      if (usedStorageEl) usedStorageEl.innerText = `${(usedBytes / (1024 ** 3)).toFixed(2)} GB (${usedPercentage}%)`;
      if (freeStorageEl) freeStorageEl.innerText = `${(freeBytes / (1024 ** 3)).toFixed(2)} GB`;
      if (progressBar) {
        progressBar.style.width = `${usedPercentage}%`;
        progressBar.style.background = usedPercentage > 85 ? '#e53e3e' : '#319795';
      }
    } else {
      fallbackLocalStorageCheck();
    }
  } catch (err) {
    fallbackLocalStorageCheck();
  }
}

function fallbackLocalStorageCheck() {
  let totalBytes = 0;
  for (let key in localStorage) {
    if (Object.prototype.hasOwnProperty.call(localStorage, key)) {
      totalBytes += (localStorage[key].length + key.length) * 2;
    }
  }
  const maxBytes = 5 * 1024 * 1024;
  const usedPercentage = Math.min(100, ((totalBytes / maxBytes) * 100)).toFixed(1);
  if (document.getElementById('totalStorage')) document.getElementById('totalStorage').innerText = "5.00 MB (Local Cache)";
  if (document.getElementById('usedStorage')) document.getElementById('usedStorage').innerText = `${(totalBytes / (1024 * 1024)).toFixed(2)} MB (${usedPercentage}%)`;
  if (document.getElementById('freeStorage')) document.getElementById('freeStorage').innerText = `${Math.max(0, (maxBytes - totalBytes) / (1024 * 1024)).toFixed(2)} MB`;
  const progressBar = document.getElementById('storageProgressBar');
  if (progressBar) progressBar.style.width = `${usedPercentage}%`;
}

function listenToUsersRealtime() {
  if (globalLoader) globalLoader.classList.add('active');
  if (unsubscribeUsersListener) unsubscribeUsersListener();

  unsubscribeUsersListener = onSnapshot(collection(db, "users"), (usersSnapshot) => {
    cachedUsersMap = {};
    usersSnapshot.forEach(docSnap => {
      cachedUsersMap[docSnap.id] = { id: docSnap.id, ...docSnap.data() };
    });
    renderUsersTableFromCache();
    if (globalLoader) globalLoader.classList.remove('active');
  }, (err) => {
    console.error("Realtime listen error:", err);
    if (userTableBody) {
      userTableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #e53e3e; padding: 15px;">เกิดข้อผิดพลาดในการโหลดข้อมูล: ${err.message}</td></tr>`;
    }
    if (globalLoader) globalLoader.classList.remove('active');
  });
}

function renderUsersTableFromCache() {
  if (!userTableBody) return;
  const allUsers = Object.values(cachedUsersMap);
  const countBadge = document.getElementById('usersCountBadge');
  if (countBadge) countBadge.textContent = `${allUsers.length} คน`;

  const searchKeyword = (document.getElementById('userSearchInput')?.value || '').trim().toLowerCase();
  const statusFilter = document.getElementById('userStatusFilter')?.value || 'all';

  let filteredUsers = allUsers.filter(u => {
    const matchText = !searchKeyword ||
      (u.name || '').toLowerCase().includes(searchKeyword) ||
      (u.email || '').toLowerCase().includes(searchKeyword);
    if (!matchText) return false;

    if (statusFilter === 'pending') return u.isApproved !== true && u.isSuspended !== true;
    if (statusFilter === 'approved') return u.isApproved === true && u.isSuspended !== true;
    if (statusFilter === 'suspended') return u.isSuspended === true;
    if (statusFilter === 'admin') return u.role === 'admin';
    return true;
  });

  filteredUsers.sort((a, b) => {
    const aApproved = a.isApproved === true ? 1 : 0;
    const bApproved = b.isApproved === true ? 1 : 0;
    if (aApproved !== bApproved) return aApproved - bApproved;
    const timeA = a.createdAt ? (a.createdAt.seconds || new Date(a.createdAt).getTime()) : 0;
    const timeB = b.createdAt ? (b.createdAt.seconds || new Date(b.createdAt).getTime()) : 0;
    return timeB - timeA;
  });

  userTableBody.innerHTML = '';

  if (filteredUsers.length === 0) {
    userTableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-sub); padding: 24px;">ไม่พบรายชื่อผู้ใช้งานที่ตรงตามเงื่อนไข</td></tr>';
    return;
  }

  const templates = getEffectivePermissionTemplates();

  filteredUsers.forEach(u => {
    const docId = u.id;
    const targetAuthUid = u.uid || u.userUid || docId;
    const isApproved = u.isApproved === true;
    const isSuspended = u.isSuspended === true;
    const isResetPending = u.forcePasswordReset === true;
    const role = u.role || 'inspector';
    const isSelected = selectedUserIdsSet.has(docId);

    const assignedRoomsArr = Array.isArray(u.assignedRooms)
      ? u.assignedRooms
      : (u.assignedRooms ? [u.assignedRooms] : []);

    const activeSysCount = role === 'admin'
      ? getServiceEntriesWithPermissions().length
      : (Array.isArray(u.allowedServices) ? u.allowedServices.length : getServiceEntriesWithPermissions().filter(e => e.requiredRole !== 'admin').length);

    const tplBadgeText = role === 'admin'
      ? 'สิทธิ์เต็มทุกระบบ'
      : (u.permissionTemplateName || `เข้าได้ ${activeSysCount} ระบบ`);

    const tr = document.createElement('tr');
    if (isSuspended) tr.style.background = 'rgba(229, 62, 62, 0.08)';

    let statusHtml = isSuspended
      ? `<span style="color:#fc8181; display: inline-flex; align-items: center; gap: 4px; font-weight: 600;"><i class="fa-solid fa-ban"></i> ถูกระงับชั่วคราว</span>`
      : isApproved
      ? `<span style="color:#a3e635; display: inline-flex; align-items: center; gap: 4px;"><i class="fa-solid fa-circle-check"></i> อนุมัติแล้ว</span>`
      : `<span style="color:#f1c40f; display: inline-flex; align-items: center; gap: 4px;"><i class="fa-solid fa-clock"></i> รออนุมัติ</span>`;

    if (isResetPending) {
      statusHtml += `<br><small style="color: #38bdf8; display: inline-flex; align-items: center; gap: 4px; margin-top: 3px;"><i class="fa-solid fa-key"></i> รอเปลี่ยนรหัสผ่าน</small>`;
    }

    const quickTplSelectHtml = role !== 'admin' ? `
      <select class="quick-row-tpl-select" data-id="${docId}" title="เปลี่ยนกลุ่มสิทธิ์ด่วนใน 1 คลิก">
        <option value="">⚡ เปลี่ยนกลุ่มสิทธิ์ด่วน...</option>
        ${templates.map(t => `<option value="${escapeHtml(t.id)}" ${u.permissionTemplateName === t.name ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
      </select>
    ` : '';

    tr.innerHTML = `
      <td style="text-align: center;">
        <input type="checkbox" class="user-row-select-cb" data-user-id="${docId}" ${isSelected ? 'checked' : ''} style="width: 16px; height: 16px; cursor: pointer; accent-color: var(--primary-color);">
      </td>
      <td style="font-weight: 500;">
        ${escapeHtml(u.name || 'ไม่ระบุชื่อ')}
        <br>
        <small style="color: var(--text-muted); display: inline-flex; align-items: center; gap: 4px; margin-top: 4px; flex-wrap: wrap;">
          ดูแล: ${assignedRoomsArr.length > 0 ? `ห้อง ${assignedRoomsArr.join(', ')}` : '<span style="opacity: 0.85;">ไม่มีห้องที่ต้องรับผิดชอบ</span>'}
          <button class="btn-action-sm btn-edit-rooms" data-id="${docId}" data-name="${escapeHtml(u.name || '')}" style="background: rgba(49, 151, 149, 0.2); color: var(--primary-color, #319795); border: 1px solid var(--primary-color, #319795); padding: 1px 6px; font-size: 0.72rem; border-radius: 4px; cursor: pointer; margin-left: 4px;">
            <i class="fa-solid fa-pen-to-square"></i> ห้อง
          </button>
        </small>
      </td>
      <td style="color: var(--text-sub);">${escapeHtml(u.email || '-')}</td>
      <td>
        <div style="display: flex; flex-direction: column; gap: 4px; align-items: flex-start;">
          <span class="role-badge ${role}">${role === 'admin' ? '👑 ผู้ดูแลระบบ' : '🛡️ ผู้ตรวจสอบ'}</span>
          <span class="perm-summary-pill">${escapeHtml(tplBadgeText)}</span>
        </div>
      </td>
      <td>${statusHtml}</td>
      <td>
        <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
          ${!isApproved ? `
            <button class="btn-action-sm btn-approve" data-id="${docId}">
              <i class="fa-solid fa-check"></i> อนุมัติ
            </button>
          ` : `
            <button class="btn-action-sm btn-reject" data-id="${docId}">
              <i class="fa-solid fa-xmark"></i> ยกเลิกอนุมัติ
            </button>
          `}

          ${quickTplSelectHtml}

          <button class="btn-action-sm btn-permissions" data-id="${docId}" style="background: rgba(56, 189, 248, 0.2); color: #38bdf8; border: 1px solid #38bdf8;">
            <i class="fa-solid fa-sliders"></i> ตั้งค่าสิทธิ์
          </button>

          <button class="btn-action-sm btn-reset-pwd" data-id="${docId}" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid #f59e0b;" title="ส่งลิงก์หรือบังคับให้ผู้ใช้เปลี่ยนรหัสผ่านเอง">
            <i class="fa-solid fa-key"></i> รีเซ็ตรหัส
          </button>

          ${!isSuspended ? `
            <button class="btn-action-sm btn-suspend" data-id="${docId}" style="background: rgba(237, 137, 54, 0.2); color: #f6ad55; border: 1px solid #ed8936;">
              <i class="fa-solid fa-user-lock"></i> ระงับ
            </button>
          ` : `
            <button class="btn-action-sm btn-unsuspend" data-id="${docId}" style="background: rgba(72, 187, 120, 0.25); color: #68d391; border: 1px solid #48bb78;">
              <i class="fa-solid fa-unlock"></i> ปลดระงับ
            </button>
          `}

          <button class="btn-action-sm btn-impersonate" data-id="${docId}" style="background: rgba(168, 85, 247, 0.22); color: #d8b4fe; border: 1px solid #a855f7;" title="ดูสิทธิ์และตัวอย่างหน้าจอในฐานะผู้ใช้นี้ (ดูอย่างเดียว)">
            <i class="fa-solid fa-eye"></i> ดูมุมมอง
          </button>

          ${role !== 'admin' ? `
            <button class="btn-action-sm btn-promote" data-id="${docId}" title="เลื่อนขั้นเป็น Admin">
              <i class="fa-solid fa-shield-halved"></i>
            </button>
          ` : `
            <button class="btn-action-sm btn-demote" data-id="${docId}" style="background:#718096; color:#fff;" title="ลดสิทธิ์เป็นผู้ตรวจสอบ">
              <i class="fa-solid fa-user"></i>
            </button>
          `}

          <button class="btn-action-sm btn-delete" data-doc-id="${docId}" data-auth-uid="${targetAuthUid}" style="background:#e53e3e; color:#fff;" title="ลบผู้ใช้">
            <i class="fa-solid fa-trash"></i>
          </button>
        </div>
      </td>
    `;

    const rowCb = tr.querySelector('.user-row-select-cb');
    if (rowCb) {
      rowCb.onchange = () => {
        if (rowCb.checked) selectedUserIdsSet.add(docId);
        else selectedUserIdsSet.delete(docId);
        updateBulkActionBarUI();
      };
    }

    const quickTplSelect = tr.querySelector('.quick-row-tpl-select');
    if (quickTplSelect) {
      quickTplSelect.onchange = async () => {
        const tplId = quickTplSelect.value;
        if (!tplId) return;
        const tpl = getEffectivePermissionTemplates().find(t => t.id === tplId);
        if (!tpl) return;

        if (globalLoader) globalLoader.classList.add('active');
        try {
          await updateDoc(doc(db, "users", docId), {
            allowedServices: tpl.allowedServices || [],
            permissions: tpl.permissions || {},
            permissionTemplateName: tpl.name,
            updatedAt: serverTimestamp()
          });
          await syncAssetInventoryPermissionsDoc([{
            userId: docId,
            userName: u.name || '',
            canManageAssets: tpl.permissions?.canManageAssets === true
          }]);
        } catch (err) {
          await popupAlert('เกิดข้อผิดพลาดในการเปลี่ยนกลุ่มสิทธิ์: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
        } finally {
          if (globalLoader) globalLoader.classList.remove('active');
        }
      };
    }

    tr.querySelector('.btn-approve')?.addEventListener('click', () => toggleApprove(docId, true));
    tr.querySelector('.btn-reject')?.addEventListener('click', () => toggleApprove(docId, false));
    tr.querySelector('.btn-permissions')?.addEventListener('click', () => openUserPermissionsModal(docId));
    tr.querySelector('.btn-reset-pwd')?.addEventListener('click', () => openResetPasswordModal(docId));
    tr.querySelector('.btn-suspend')?.addEventListener('click', () => openSuspendUserModal(docId));
    tr.querySelector('.btn-unsuspend')?.addEventListener('click', () => unsuspendUserAccount(docId, u.name));
    tr.querySelector('.btn-impersonate')?.addEventListener('click', () => startImpersonatingUser(docId));
    tr.querySelector('.btn-promote')?.addEventListener('click', () => changeUserRole(docId, 'admin', u.name));
    tr.querySelector('.btn-demote')?.addEventListener('click', () => changeUserRole(docId, 'inspector', u.name));
    tr.querySelector('.btn-edit-rooms')?.addEventListener('click', () => openEditUserRoomsModal(docId, u.name || 'ผู้ใช้งาน', assignedRoomsArr));
    tr.querySelector('.btn-delete')?.addEventListener('click', () => deleteUser(docId, targetAuthUid, u.name));

    userTableBody.appendChild(tr);
  });
}

// -------------------------------------------------------------
// Modal จัดการสิทธิ์รายบุคคล (เลือกกลุ่มสิทธิ์ด่วน / คัดลอกสิทธิ์ / เพิ่มสิทธิ์ใหม่ / เปิด-ปิดรายจุด)
// -------------------------------------------------------------
function openUserPermissionsModal(userId) {
  const userObj = cachedUsersMap[userId];
  if (!userObj) return;

  const modal = document.getElementById('userPermissionsModal');
  const nameEl = document.getElementById('permModalUserName');
  const adminNoticeEl = document.getElementById('permModalAdminNotice');
  const quickTemplatesRow = document.getElementById('modalQuickTemplatesRow');
  const copyUserSelect = document.getElementById('copyFromUserSelect');
  const step1ListEl = document.getElementById('permStep1SystemsList');
  const step2ListEl = document.getElementById('permStep2ModulesList');
  const saveBtn = document.getElementById('savePermModalBtn');
  const cancelBtn = document.getElementById('cancelPermModalBtn');
  const closeX = document.getElementById('closePermModalX');

  const enableAllSystemsBtn = document.getElementById('enableAllSystemsBtn');
  const disableAllSystemsBtn = document.getElementById('disableAllSystemsBtn');
  const presetAllBtn = document.getElementById('presetPermAllBtn');

  if (!modal || !step1ListEl || !step2ListEl) return;

  const isAdminUser = userObj.role === 'admin';
  let serviceEntries = getServiceEntriesWithPermissions();
  const currentPerms = resolveUserPermissions(userObj);
  let appliedTemplateName = userObj.permissionTemplateName || 'กำหนดเอง';

  const userAllowedArr = Array.isArray(userObj.allowedServices) ? userObj.allowedServices : null;
  const enabledSystemsState = {};
  serviceEntries.forEach(entry => {
    enabledSystemsState[entry.serviceId] = isAdminUser
      ? true
      : (userAllowedArr !== null
          ? userAllowedArr.includes(entry.serviceId)
          : (entry.requiredRole !== 'admin'));
  });

  const internalPermsState = { ...currentPerms };

  nameEl.textContent = userObj.name || userObj.email || 'ผู้ใช้งาน';
  if (adminNoticeEl) adminNoticeEl.style.display = isAdminUser ? 'inline' : 'none';

  if (quickTemplatesRow) {
    const templates = getEffectivePermissionTemplates();
    quickTemplatesRow.innerHTML = templates.map(tpl => `
      <button type="button" class="mini-pill-btn modal-apply-tpl-btn" data-tpl-id="${escapeHtml(tpl.id)}" style="border-color: ${tpl.color || '#319795'}66; background: ${tpl.color || '#319795'}20; color: var(--text-heading);">
        <span style="width: 8px; height: 8px; border-radius: 50%; background: ${tpl.color || '#319795'}; display: inline-block;"></span>
        ${escapeHtml(tpl.name)}
      </button>
    `).join('');

    quickTemplatesRow.querySelectorAll('.modal-apply-tpl-btn').forEach(btn => {
      btn.onclick = () => {
        const tpl = templates.find(t => t.id === btn.dataset.tplId);
        if (!tpl) return;
        appliedTemplateName = tpl.name;
        serviceEntries.forEach(e => {
          enabledSystemsState[e.serviceId] = Array.isArray(tpl.allowedServices) && tpl.allowedServices.includes(e.serviceId);
          e.permissions.forEach(p => {
            internalPermsState[p.key] = tpl.permissions ? (tpl.permissions[p.key] === true) : false;
          });
        });
        renderStep1Systems();
        renderStep2Modules();
      };
    });
  }

  if (copyUserSelect) {
    const otherUsers = Object.values(cachedUsersMap).filter(u => u.id !== userId);
    copyUserSelect.innerHTML = `<option value="">-- เลือกต้นแบบผู้ใช้ --</option>` +
      otherUsers.map(u => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name || u.email || u.id)}</option>`).join('');

    copyUserSelect.onchange = () => {
      const sourceId = copyUserSelect.value;
      if (!sourceId || !cachedUsersMap[sourceId]) return;
      const srcUser = cachedUsersMap[sourceId];
      const srcPerms = resolveUserPermissions(srcUser);
      const srcAllowed = Array.isArray(srcUser.allowedServices) ? srcUser.allowedServices : null;
      appliedTemplateName = srcUser.permissionTemplateName || `คัดลอกจาก ${srcUser.name || 'ผู้ใช้'}`;

      serviceEntries.forEach(e => {
        enabledSystemsState[e.serviceId] = srcUser.role === 'admin'
          ? true
          : (srcAllowed !== null ? srcAllowed.includes(e.serviceId) : (e.requiredRole !== 'admin'));
        e.permissions.forEach(p => {
          internalPermsState[p.key] = srcPerms[p.key] === true;
        });
      });
      renderStep1Systems();
      renderStep2Modules();
    };
  }

  function renderStep1Systems() {
    step1ListEl.innerHTML = serviceEntries.map(entry => {
      const isEnabled = enabledSystemsState[entry.serviceId] === true;
      return `
        <label class="toggle-system-card ${isEnabled ? 'active' : ''}">
          <div style="display: flex; align-items: center; gap: 9px; min-width: 0;">
            <input type="checkbox" class="step1-system-cb" data-service-id="${escapeHtml(entry.serviceId)}" ${isEnabled ? 'checked' : ''} style="accent-color: #38bdf8; width: 16px; height: 16px; cursor: pointer; flex-shrink: 0;">
            <i class="${escapeHtml(entry.icon)}" style="color: ${isEnabled ? '#38bdf8' : 'var(--text-muted)'}; font-size: 0.95rem; flex-shrink: 0;"></i>
            <div style="min-width: 0;">
              <div style="font-size: 0.84rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                ${escapeHtml(entry.title)}
              </div>
              <div style="font-size: 0.7rem; color: ${isEnabled ? '#38bdf8' : 'var(--text-muted)'};">
                ${isEnabled ? '✓ เปิดใช้งาน' : '✕ ปิดการเข้าถึง'}
              </div>
            </div>
          </div>
        </label>
      `;
    }).join('');

    step1ListEl.querySelectorAll('.step1-system-cb').forEach(cb => {
      cb.onchange = () => {
        appliedTemplateName = 'กำหนดเอง';
        enabledSystemsState[cb.dataset.serviceId] = cb.checked;
        renderStep1Systems();
        renderStep2Modules();
      };
    });
  }

  function renderStep2Modules() {
    serviceEntries = getServiceEntriesWithPermissions();
    step2ListEl.innerHTML = serviceEntries.map(entry => {
      const isSystemEnabled = enabledSystemsState[entry.serviceId] === true;
      const hasSubPerms = entry.permissions && entry.permissions.length > 0;

      const subPermsHtml = hasSubPerms
        ? entry.permissions.map(p => {
            const isChecked = isSystemEnabled && (internalPermsState[p.key] === true);
            return `
              <label class="perm-switch-row ${isSystemEnabled ? '' : 'disabled'}">
                <div style="flex: 1;">
                  <div style="font-size: 0.83rem; font-weight: 500; color: var(--text-heading);">
                    ${escapeHtml(p.label)}
                    ${p.isCustom ? '<span style="font-size: 0.66rem; background: rgba(56,189,248,0.16); color: #38bdf8; padding: 1px 6px; border-radius: 6px; margin-left: 4px;">เพิ่มเอง</span>' : ''}
                  </div>
                  ${p.desc ? `<div style="font-size: 0.72rem; color: var(--text-muted); margin-top: 2px;">${escapeHtml(p.desc)}</div>` : ''}
                </div>
                <input type="checkbox" class="step2-perm-cb modern-switch" data-key="${escapeHtml(p.key)}" ${isChecked ? 'checked' : ''} ${isSystemEnabled ? '' : 'disabled'}>
              </label>
            `;
          }).join('')
        : `<div style="font-size: 0.78rem; color: var(--text-muted); padding: 4px 6px;">ระบบนี้ไม่มีสิทธิ์ย่อยเพิ่มเติม</div>`;

      return `
        <div class="module-perm-box ${isSystemEnabled ? 'active' : 'inactive'}">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 8px;">
            <div style="display: flex; align-items: center; gap: 8px; font-size: 0.88rem; font-weight: 600; color: ${isSystemEnabled ? 'var(--primary-color)' : 'var(--text-muted)'};">
              <i class="${escapeHtml(entry.icon)}"></i>
              <span>${escapeHtml(entry.title)}</span>
            </div>
            <div style="display: flex; gap: 5px; flex-wrap: wrap;">
              <button type="button" class="mini-pill-btn info module-add-perm-btn" data-service-id="${escapeHtml(entry.serviceId)}" title="เพิ่มสิทธิ์ใหม่ในระบบนี้">
                + เพิ่มสิทธิ์
              </button>
              ${isSystemEnabled && hasSubPerms ? `
                <button type="button" class="mini-pill-btn primary module-select-all-btn" data-service-id="${escapeHtml(entry.serviceId)}">เลือกทั้งหมด</button>
                <button type="button" class="mini-pill-btn muted module-clear-all-btn" data-service-id="${escapeHtml(entry.serviceId)}">ล้างทั้งหมด</button>
              ` : ''}
            </div>
          </div>
          <div style="display: flex; flex-direction: column; gap: 6px;">
            ${subPermsHtml}
          </div>
        </div>
      `;
    }).join('');

    step2ListEl.querySelectorAll('.step2-perm-cb').forEach(cb => {
      cb.onchange = () => {
        appliedTemplateName = 'กำหนดเอง';
        internalPermsState[cb.dataset.key] = cb.checked;
      };
    });

    step2ListEl.querySelectorAll('.module-add-perm-btn').forEach(btn => {
      btn.onclick = () => {
        openAddCustomPermissionModal(btn.dataset.serviceId, (newPerm) => {
          internalPermsState[newPerm.key] = true;
          enabledSystemsState[btn.dataset.serviceId] = true;
          renderStep1Systems();
          renderStep2Modules();
        });
      };
    });

    step2ListEl.querySelectorAll('.module-select-all-btn').forEach(btn => {
      btn.onclick = () => {
        appliedTemplateName = 'กำหนดเอง';
        const entry = serviceEntries.find(e => e.serviceId === btn.dataset.serviceId);
        if (entry) {
          entry.permissions.forEach(p => { internalPermsState[p.key] = true; });
          renderStep2Modules();
        }
      };
    });

    step2ListEl.querySelectorAll('.module-clear-all-btn').forEach(btn => {
      btn.onclick = () => {
        appliedTemplateName = 'กำหนดเอง';
        const entry = serviceEntries.find(e => e.serviceId === btn.dataset.serviceId);
        if (entry) {
          entry.permissions.forEach(p => { internalPermsState[p.key] = false; });
          renderStep2Modules();
        }
      };
    });
  }

  renderStep1Systems();
  renderStep2Modules();
  modal.style.display = 'flex';

  if (enableAllSystemsBtn) {
    enableAllSystemsBtn.onclick = () => {
      appliedTemplateName = 'กำหนดเอง';
      serviceEntries.forEach(e => { enabledSystemsState[e.serviceId] = true; });
      renderStep1Systems();
      renderStep2Modules();
    };
  }

  if (disableAllSystemsBtn) {
    disableAllSystemsBtn.onclick = () => {
      appliedTemplateName = 'กำหนดเอง';
      serviceEntries.forEach(e => { enabledSystemsState[e.serviceId] = false; });
      renderStep1Systems();
      renderStep2Modules();
    };
  }

  if (presetAllBtn) {
    presetAllBtn.onclick = () => {
      appliedTemplateName = 'กำหนดเอง';
      serviceEntries.forEach(entry => {
        const isSysOn = enabledSystemsState[entry.serviceId] === true;
        entry.permissions.forEach(p => { internalPermsState[p.key] = isSysOn; });
      });
      renderStep2Modules();
    };
  }

  const closeModal = () => { modal.style.display = 'none'; };
  if (cancelBtn) cancelBtn.onclick = closeModal;
  if (closeX) closeX.onclick = closeModal;

  if (saveBtn) {
    saveBtn.onclick = async () => {
      const selectedServices = serviceEntries
        .filter(entry => enabledSystemsState[entry.serviceId] === true)
        .map(entry => entry.serviceId);

      const finalPermissions = {};
      serviceEntries.forEach(entry => {
        const isSysEnabled = enabledSystemsState[entry.serviceId] === true;
        entry.permissions.forEach(p => {
          finalPermissions[p.key] = isSysEnabled ? (internalPermsState[p.key] === true) : false;
        });
      });

      if (globalLoader) globalLoader.classList.add('active');
      try {
        await updateDoc(doc(db, "users", userId), {
          allowedServices: selectedServices,
          permissions: finalPermissions,
          permissionTemplateName: appliedTemplateName,
          updatedAt: serverTimestamp()
        });
        await syncAssetInventoryPermissionsDoc([{
          userId: userId,
          userName: userObj.name || '',
          canManageAssets: finalPermissions.canManageAssets === true
        }]);
        modal.style.display = 'none';
        await popupAlert(`บันทึกสิทธิ์การเข้าใช้งานของ "${userObj.name || 'ผู้ใช้'}" เรียบร้อยแล้ว!`, 'บันทึกสิทธิ์สำเร็จ', 'success');
      } catch (err) {
        await popupAlert("เกิดข้อผิดพลาดในการบันทึกสิทธิ์: " + err.message, "เกิดข้อผิดพลาด", "danger");
      } finally {
        if (globalLoader) globalLoader.classList.remove('active');
      }
    };
  }
}

// -------------------------------------------------------------
// ระบบระงับบัญชีชั่วคราว / ดูในฐานะผู้ใช้นี้ / แก้ไขห้อง / ลบผู้ใช้
// -------------------------------------------------------------
function openSuspendUserModal(userId) {
  const userObj = cachedUsersMap[userId];
  if (!userObj) return;

  const modal = document.getElementById('suspendUserModal');
  const nameEl = document.getElementById('suspendTargetUserName');
  const reasonInput = document.getElementById('suspendReasonInput');
  const cancelBtn = document.getElementById('cancelSuspendBtn');
  const confirmBtn = document.getElementById('confirmSuspendBtn');
  if (!modal) return;

  nameEl.textContent = userObj.name || userObj.email || 'ผู้ใช้งาน';
  reasonInput.value = userObj.suspendReason || '';
  modal.style.display = 'flex';
  setTimeout(() => reasonInput.focus(), 100);

  cancelBtn.onclick = () => { modal.style.display = 'none'; };
  confirmBtn.onclick = async () => {
    const reason = reasonInput.value.trim();
    if (globalLoader) globalLoader.classList.add('active');
    try {
      await updateDoc(doc(db, "users", userId), {
        isSuspended: true,
        suspendReason: reason || 'บัญชีถูกระงับการใช้งานชั่วคราวโดยผู้ดูแลระบบ',
        suspendedAt: serverTimestamp()
      });
      modal.style.display = 'none';
      await popupAlert(`ระงับบัญชีของ "${userObj.name || 'ผู้ใช้'}" ชั่วคราวเรียบร้อยแล้ว`, 'ระงับบัญชีสำเร็จ', 'warning');
    } catch (err) {
      await popupAlert("เกิดข้อผิดพลาดในการระงับบัญชี: " + err.message, "เกิดข้อผิดพลาด", "danger");
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  };
}

async function unsuspendUserAccount(userId, userName = 'ผู้ใช้นี้') {
  const confirmed = await popupConfirm(
    `คุณต้องการปลดระงับบัญชีของ "${userName}" ใช่หรือไม่?`,
    'ยืนยันการปลดระงับบัญชี',
    'ปลดระงับบัญชี',
    false
  );
  if (!confirmed) return;

  if (globalLoader) globalLoader.classList.add('active');
  try {
    await updateDoc(doc(db, "users", userId), {
      isSuspended: false,
      suspendReason: '',
      unsuspendedAt: serverTimestamp()
    });
    await popupAlert(`ปลดระงับบัญชีของ "${userName}" เรียบร้อยแล้ว!`, 'ปลดระงับบัญชีสำเร็จ', 'success');
  } catch (err) {
    await popupAlert("เกิดข้อผิดพลาด: " + err.message, "เกิดข้อผิดพลาด", "danger");
  } finally {
    if (globalLoader) globalLoader.classList.remove('active');
  }
}

function startImpersonatingUser(userId) {
  const targetUser = cachedUsersMap[userId];
  if (!targetUser) return;

  const targetName = targetUser.name || targetUser.email || 'ผู้ใช้งาน';
  const targetEmail = targetUser.email || '-';
  const targetRole = targetUser.role || 'inspector';
  const targetIsApproved = (targetUser.isApproved === true || targetRole === 'admin') ? 'true' : 'false';
  const targetOwnClass = String(targetUser.ownClass || targetUser.classRoom || '').trim();
  const targetRooms = Array.isArray(targetUser.assignedRooms) ? targetUser.assignedRooms : (targetUser.assignedRooms ? [targetUser.assignedRooms] : []);
  const targetManagedClassRooms = Array.isArray(targetUser.managedClassRooms) ? targetUser.managedClassRooms : [];
  const targetPermissions = resolveUserPermissions(targetUser);
  const targetAllowedServices = Array.isArray(targetUser.allowedServices) ? targetUser.allowedServices : null;

  const modal = document.getElementById('previewUserCapabilityModal');
  const nameEl = document.getElementById('previewCapUserName');
  const metaEl = document.getElementById('previewCapUserMeta');
  const roomsEl = document.getElementById('previewCapRoomsInfo');
  const listEl = document.getElementById('previewCapModulesList');
  const closeX = document.getElementById('closePreviewCapModalX');
  const cancelBtn = document.getElementById('cancelPreviewCapBtn');
  const launchPortalBtn = document.getElementById('launchPreviewPortalBtn');

  if (!modal || !listEl) return;

  const statusText = targetUser.isSuspended === true
    ? '⛔ ถูกระงับชั่วคราว'
    : (targetIsApproved === 'true' ? '✅ อนุมัติแล้ว' : '⏳ รออนุมัติ');
  const roleText = targetRole === 'admin' ? '👑 ผู้ดูแลระบบ (Admin)' : '🛡️ ผู้ตรวจสอบ (Inspector)';

  nameEl.textContent = targetName;
  metaEl.textContent = `${targetEmail} • ${roleText} • ${statusText}`;

  const roomsDisplay = targetRooms.length > 0
    ? targetRooms.map(r => `ห้อง ${escapeHtml(String(r).replace(/^ห้อง\s*/, ''))}`).join(', ')
    : '<span style="color: var(--text-muted);">ไม่มีห้องที่ต้องรับผิดชอบ</span>';
  const classRoomsDisplay = targetManagedClassRooms.length > 0
    ? targetManagedClassRooms.map(c => escapeHtml(c)).join(', ')
    : '<span style="color: var(--text-muted);">ไม่มีห้องเรียนที่ดูแล</span>';
  const ownClassDisplay = targetOwnClass ? escapeHtml(targetOwnClass) : 'ไม่ระบุ';

  roomsEl.innerHTML = `
    <div><strong>ชั้นเรียนของตัวเอง:</strong> ${ownClassDisplay}</div>
    <div style="margin-top: 3px;"><strong>หมายเลขห้องที่รับผิดชอบ:</strong> ${roomsDisplay}</div>
    <div style="margin-top: 3px;"><strong>ห้องเรียนที่ดูแล:</strong> ${classRoomsDisplay}</div>
  `;

  const serviceEntries = getServiceEntriesWithPermissions();
  listEl.innerHTML = serviceEntries.map(entry => {
    const isSystemAllowed = targetRole === 'admin'
      ? true
      : (targetAllowedServices !== null
          ? targetAllowedServices.includes(entry.serviceId)
          : (entry.requiredRole !== 'admin'));

    const permsHtml = entry.permissions && entry.permissions.length > 0
      ? entry.permissions.map(p => {
          const canDo = isSystemAllowed && (targetPermissions[p.key] === true);
          return `
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 10px; border-radius: 8px; background: var(--modal-list-bg); border: 1px solid var(--border-color); font-size: 0.82rem;">
              <span style="color: ${canDo ? 'var(--text-heading)' : 'var(--text-muted)'}; ${canDo ? '' : 'text-decoration: line-through; opacity: 0.72;'}">
                ${escapeHtml(p.label)}
              </span>
              <span style="font-size: 0.74rem; font-weight: 600; padding: 2px 8px; border-radius: 999px; white-space: nowrap; ${
                canDo
                  ? 'background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35);'
                  : 'background: rgba(239, 68, 68, 0.14); color: #fca5a5; border: 1px solid rgba(239, 68, 68, 0.3);'
              }">
                ${canDo ? '✓ ทำได้' : '✕ ทำไม่ได้'}
              </span>
            </div>
          `;
        }).join('')
      : `<div style="font-size: 0.78rem; color: var(--text-muted);">ไม่มีสิทธิ์ย่อยเพิ่มเติม</div>`;

    return `
      <div class="module-perm-box ${isSystemAllowed ? 'active' : 'inactive'}">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
          <strong style="font-size: 0.88rem; color: ${isSystemAllowed ? 'var(--primary-color)' : 'var(--text-muted)'};">
            <i class="${escapeHtml(entry.icon)}"></i> ${escapeHtml(entry.title)}
          </strong>
          <span style="font-size: 0.74rem; font-weight: 600; padding: 2px 9px; border-radius: 999px; ${
            isSystemAllowed
              ? 'background: rgba(56, 189, 248, 0.16); color: #38bdf8;'
              : 'background: rgba(239, 68, 68, 0.15); color: #fc8181;'
          }">
            ${isSystemAllowed ? 'เปิดให้เข้าใช้งาน' : 'ปิดการเข้าถึงระบบนี้'}
          </span>
        </div>
        <div style="display: flex; flex-direction: column; gap: 5px;">
          ${permsHtml}
        </div>
      </div>
    `;
  }).join('');

  modal.style.display = 'flex';

  const closeModal = () => { modal.style.display = 'none'; };
  closeX.onclick = closeModal;
  cancelBtn.onclick = closeModal;

  launchPortalBtn.onclick = () => {
    if (localStorage.getItem('isImpersonating') !== 'true') {
      localStorage.setItem('adminBackupSession', JSON.stringify({
        inspectorName: localStorage.getItem('inspectorName') || 'ผู้ดูแลระบบ',
        userRole: localStorage.getItem('userRole') || 'admin',
        isApproved: localStorage.getItem('isApproved') || 'true',
        ownClass: localStorage.getItem('ownClass') || '',
        assignedRooms: localStorage.getItem('assignedRooms') || '[]',
        managedClassRooms: localStorage.getItem('managedClassRooms') || '[]',
        userPermissions: localStorage.getItem('userPermissions') || '{}',
        allowedServices: localStorage.getItem('allowedServices') || '[]',
        currentUserId: localStorage.getItem('currentUserId') || (auth.currentUser?.uid || ''),
        adminReturnUrl: window.location.href
      }));
    }

    localStorage.setItem('isImpersonating', 'true');
    localStorage.setItem('impersonatedUserId', userId);
    localStorage.setItem('currentUserId', userId);
    localStorage.setItem('isInspectorLoggedIn', 'true');
    localStorage.setItem('inspectorName', targetName);
    localStorage.setItem('userRole', targetRole);
    localStorage.setItem('isApproved', targetIsApproved);
    localStorage.setItem('ownClass', targetOwnClass);
    localStorage.setItem('assignedRooms', JSON.stringify(targetRooms));
    localStorage.setItem('managedClassRooms', JSON.stringify(targetManagedClassRooms));
    localStorage.setItem('userPermissions', JSON.stringify(targetPermissions));

    if (targetAllowedServices !== null) {
      localStorage.setItem('allowedServices', JSON.stringify(targetAllowedServices));
    } else {
      localStorage.removeItem('allowedServices');
    }

    const portalUrl = window.location.pathname.includes('/pages/') ? '../index.html' : './index.html';
    window.location.href = portalUrl;
  };
}

async function openEditUserRoomsModal(userId, userName, currentAssignedRooms) {
  const modal = document.getElementById('editUserRoomsModal');
  const titleName = document.getElementById('editUserRoomsName');
  const container = document.getElementById('editUserRoomsCheckboxes');
  const saveBtn = document.getElementById('saveUserRoomsBtn');
  const cancelBtn = document.getElementById('cancelUserRoomsBtn');
  if (!modal || !container) return;

  if (Object.keys(masterRoomsData).length === 0) await loadMasterRooms();

  titleName.textContent = userName;
  container.innerHTML = '';

  const masterRoomIds = Object.keys(masterRoomsData).sort((a, b) => {
    const nameA = masterRoomsData[a]?.name || '';
    const nameB = masterRoomsData[b]?.name || '';
    const numA = parseInt((nameA.match(/\d+/) || [0])[0], 10);
    const numB = parseInt((nameB.match(/\d+/) || [0])[0], 10);
    if (numA !== numB) return numA - numB;
    return nameA.localeCompare(nameB, 'th');
  });

  const isInitiallyNoRooms = !Array.isArray(currentAssignedRooms) || currentAssignedRooms.length === 0;

  // ปุ่มตัวเลือก "ไม่มีห้องที่ต้องรับผิดชอบ"
  const noRoomLabel = document.createElement('label');
  noRoomLabel.id = 'adminNoAssignedRoomsLabel';
  noRoomLabel.style.cssText = `
    display: inline-flex; align-items: center; gap: 6px;
    background: ${isInitiallyNoRooms ? 'var(--primary-color, #319795)' : 'rgba(255,255,255,0.05)'};
    color: ${isInitiallyNoRooms ? '#ffffff' : 'var(--text-main)'};
    padding: 6px 14px; border-radius: 20px;
    border: 1px solid ${isInitiallyNoRooms ? 'var(--primary-color, #319795)' : 'rgba(255,255,255,0.15)'};
    cursor: pointer; font-size: 0.85rem; font-weight: ${isInitiallyNoRooms ? '600' : '500'};
    transition: all 0.2s;
  `;
  noRoomLabel.innerHTML = `
    <input type="checkbox" id="adminNoAssignedRoomsCb" ${isInitiallyNoRooms ? 'checked' : ''} style="display: none;">
    <i class="fa-solid ${isInitiallyNoRooms ? 'fa-check' : 'fa-ban'}" id="adminNoAssignedRoomsIcon"></i>
    <span>ไม่มีห้องที่ต้องรับผิดชอบ</span>
  `;
  container.appendChild(noRoomLabel);

  const noRoomCb = noRoomLabel.querySelector('#adminNoAssignedRoomsCb');
  const noRoomIcon = noRoomLabel.querySelector('#adminNoAssignedRoomsIcon');

  function syncNoRoomVisual(checked) {
    noRoomCb.checked = checked;
    noRoomLabel.style.background = checked ? 'var(--primary-color, #319795)' : 'rgba(255,255,255,0.05)';
    noRoomLabel.style.color = checked ? '#ffffff' : 'var(--text-main)';
    noRoomLabel.style.borderColor = checked ? 'var(--primary-color, #319795)' : 'rgba(255,255,255,0.15)';
    noRoomLabel.style.fontWeight = checked ? '600' : '500';
    if (noRoomIcon) {
      noRoomIcon.className = `fa-solid ${checked ? 'fa-check' : 'fa-ban'}`;
    }
  }

  if (masterRoomIds.length === 0) {
    const emptyNote = document.createElement('span');
    emptyNote.style.cssText = 'color:#a0aec0; font-size:0.82rem; display:block; width:100%; margin-top:4px;';
    emptyNote.textContent = 'ยังไม่มีรายการห้องเรียนหลักในระบบ';
    container.appendChild(emptyNote);
  } else {
    masterRoomIds.forEach(id => {
      const rawName = masterRoomsData[id]?.name || id;
      const roomNumOnly = rawName.replace(/^ห้อง\s*/, '').trim();
      const isChecked = !isInitiallyNoRooms && (currentAssignedRooms.includes(roomNumOnly) || currentAssignedRooms.includes(rawName));

      const label = document.createElement('label');
      label.style.cssText = "display: inline-flex; align-items: center; gap: 6px; background: rgba(255,255,255,0.05); padding: 6px 12px; border-radius: 20px; border: 1px solid rgba(255,255,255,0.1); cursor: pointer; font-size: 0.85rem; color: var(--text-main);";
      label.innerHTML = `
        <input type="checkbox" class="user-room-checkbox" value="${escapeHtml(roomNumOnly)}" ${isChecked ? 'checked' : ''} style="accent-color: var(--primary-color, #319795);">
        <span>${escapeHtml(rawName.startsWith('ห้อง') ? rawName : `ห้อง ${rawName}`)}</span>
      `;
      container.appendChild(label);
    });
  }

  noRoomCb.onchange = () => {
    if (noRoomCb.checked) {
      container.querySelectorAll('.user-room-checkbox').forEach(cb => { cb.checked = false; });
      syncNoRoomVisual(true);
    } else {
      syncNoRoomVisual(false);
    }
  };

  container.querySelectorAll('.user-room-checkbox').forEach(cb => {
    cb.onchange = () => {
      const anyChecked = Array.from(container.querySelectorAll('.user-room-checkbox')).some(c => c.checked);
      syncNoRoomVisual(!anyChecked);
    };
  });

  modal.style.display = 'flex';
  cancelBtn.onclick = () => { modal.style.display = 'none'; };
  saveBtn.onclick = async () => {
    const selectedRooms = noRoomCb.checked
      ? []
      : Array.from(container.querySelectorAll('.user-room-checkbox:checked')).map(cb => cb.value);

    if (globalLoader) globalLoader.classList.add('active');
    try {
      await updateDoc(doc(db, "users", userId), { assignedRooms: selectedRooms });
      modal.style.display = 'none';
      const msg = selectedRooms.length > 0
        ? `บันทึกห้องที่ดูแลของ "${userName}" (ห้อง ${selectedRooms.join(', ')}) เรียบร้อยแล้ว`
        : `บันทึกสถานะ "ไม่มีห้องที่ต้องรับผิดชอบ" ให้ "${userName}" เรียบร้อยแล้ว`;
      await popupAlert(msg, 'บันทึกห้องที่ดูแลสำเร็จ', 'success');
    } catch (err) {
      await popupAlert("เกิดข้อผิดพลาด: " + err.message, "เกิดข้อผิดพลาด", "danger");
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  };
}

async function toggleApprove(docId, status) {
  const confirmed = await popupConfirm(
    `คุณต้องการ ${status ? 'อนุมัติ' : 'ยกเลิกอนุมัติ'} สิทธิ์ผู้ใช้นี้ใช่หรือไม่?`,
    status ? 'ยืนยันการอนุมัติสิทธิ์' : 'ยืนยันการยกเลิกอนุมัติ',
    status ? 'อนุมัติสิทธิ์' : 'ยกเลิกอนุมัติ',
    !status
  );
  if (confirmed) {
    if (globalLoader) globalLoader.classList.add('active');
    try {
      await updateDoc(doc(db, "users", docId), { isApproved: status });
    } catch (err) {
      await popupAlert('เกิดข้อผิดพลาด: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  }
}

async function changeUserRole(docId, targetRole, userName = 'ผู้ใช้นี้') {
  const roleNameText = targetRole === 'admin' ? 'ผู้ดูแลระบบ (Admin)' : 'ผู้ตรวจสอบ (Inspector)';
  const confirmed = await popupConfirm(
    `คุณต้องการเปลี่ยนสิทธิ์ของ "${userName}" ให้เป็น ${roleNameText} ใช่หรือไม่?`,
    'ยืนยันการเปลี่ยนระดับสิทธิ์',
    'ยืนยันเปลี่ยนสิทธิ์',
    false
  );
  if (confirmed) {
    if (globalLoader) globalLoader.classList.add('active');
    try {
      await updateDoc(doc(db, "users", docId), { role: targetRole, isApproved: true });
    } catch (err) {
      await popupAlert('เกิดข้อผิดพลาด: ' + err.message, 'เกิดข้อผิดพลาด', 'danger');
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  }
}

async function deleteUser(docId, authUid, userName = 'ผู้ใช้นี้') {
  const confirmed = await popupConfirm(
    `คุณต้องการลบ "${userName}" ออกจากระบบอย่างถาวรใช่หรือไม่?`,
    'ยืนยันการลบผู้ใช้งาน',
    'ลบผู้ใช้งานถาวร',
    true
  );
  if (confirmed) {
    if (globalLoader) globalLoader.classList.add('active');
    try {
      if (authUid && authUid !== 'undefined') {
        const authResult = await deleteAuthUserViaGAS(authUid);
        if (authResult && authResult.status === "error") {
          await popupAlert(`ไม่สามารถลบบัญชี Authentication ได้:\n${authResult.message}`, 'ลบบัญชีไม่สำเร็จ', 'warning');
          if (globalLoader) globalLoader.classList.remove('active');
          return;
        }
      }
      await deleteDoc(doc(db, "users", docId));
      await syncAssetInventoryPermissionsDoc([{
        userId: docId,
        userName: userName,
        canManageAssets: false
      }]);
      selectedUserIdsSet.delete(docId);
      updateBulkActionBarUI();
      await popupAlert(`ลบผู้ใช้ "${userName}" ออกจากระบบเรียบร้อยแล้ว`, 'ลบผู้ใช้สำเร็จ', 'success');
    } catch (err) {
      await popupAlert(err.message || String(err), 'เกิดข้อผิดพลาดในการลบผู้ใช้', 'danger');
    } finally {
      if (globalLoader) globalLoader.classList.remove('active');
    }
  }
}

function deleteAuthUserViaGAS(uid) {
  return fetch(GOOGLE_APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "deleteAuthUser", uid: uid })
  })
  .then(res => res.json())
  .catch(err => ({ status: "error", message: err.toString() }));
}