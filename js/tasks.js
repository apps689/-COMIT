// ============================================================================
// ระบบติดตามงานและรายงานความคืบหน้า (js/tasks.js)
// - เชื่อมต่อภารกิจหลักประจำวัน "ตรวจเช็กความเรียบร้อยห้องเรียน" ไปยังหน้า inspection.html
// - นับจำนวนห้องทั้งหมด / ตรวจเสร็จแล้ว / ตรวจสอบสถานะ "บันทึกตรวจเสร็จสิ้น" (ถึงแม้ 100% แต่ยังไม่กดบันทึก งานก็ยังไม่ถือว่าเสร็จ)
// - แยกเงื่อนไขงานจันทร์–ศุกร์ (ยกเว้นวันหยุดราชการ) กับวันเสาร์–อาทิตย์ (วันพิเศษไม่บังคับ) ไม่มีสถานะงานล่าช้า
// - รองรับทั้งสิทธิ์หลัก (canAssignTasks) และสิทธิ์ย่อย (Sub-Permissions) ของบริการ
// - ซิงก์ป้าย "กลุ่มสิทธิ์" (permissionTemplateName) และสีป้ายจาก settings/permission_config
// - รองรับการแนบรูปภาพรายงานความคืบหน้า พร้อมจำกัดจำนวนไฟล์ ขนาดไฟล์ และบีบอัดรูปอัตโนมัติ
// - ซิงก์ข้อมูลงานลง localStorage (assigned_tasks_sync) เพื่อเชื่อมกับหน้าปฏิทินทันที
// ============================================================================

import * as fbConfig from "./firebase-config.js";
import "./settings_modal.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

// ============================================================================
// ตั้งค่าการจำกัดไฟล์รูปภาพสำหรับรายงานความคืบหน้า
// ============================================================================
const REPORT_IMAGE_LIMITS = {
  maxCount: 3,                 // จำกัดสูงสุด 3 รูปต่อการรายงาน 1 ครั้ง
  maxFileSizeMB: 5,            // จำกัดขนาดไฟล์ต้นฉบับไม่เกิน 5 MB ต่อรูป
  maxDimensionPx: 1024,        // ย่อด้านที่ยาวที่สุดไม่เกิน 1024px
  jpegQuality: 0.72,           // คุณภาพการบีบอัด JPEG (72%)
  maxTotalPayloadKB: 550       // จำกัดขนาดข้อมูลรูปภาพรวมต่อรายงานไม่เกิน ~550 KB
};

let pendingReportImages = []; // [{ id, name, dataUrl, sizeKB }]

// สีมาตรฐานของกลุ่มสิทธิ์ (กรณีแอดมินใช้กลุ่มสิทธิ์สำเร็จรูปมาตรฐาน)
const DEFAULT_TEMPLATE_COLORS = {
  "ครูผู้ตรวจทั่วไป": "#319795",
  "ผู้บริหาร (ดูรายงานอย่างเดียว)": "#38bdf8",
  "เจ้าหน้าที่พัสดุ / ครุภัณฑ์": "#fbbf24",
  "งานกิจกรรมและประชาสัมพันธ์": "#c084fc"
};

let currentUser = null;
let currentUserProfile = null;
let currentUserUid = null;
let currentUserName = localStorage.getItem("inspectorName") || "ผู้ใช้งาน";
let currentUserRole = localStorage.getItem("userRole") || "guest";
let centralCurrentSemester = localStorage.getItem("central_current_semester") || "1";

let allTasks = [];
let usersList = [];
let permissionTemplatesMap = {}; // name -> { name, color }
let selectedAssigneeUids = new Set();
let activeFilter = "all";

let unsubscribeTasks = null;
let unsubscribeUsers = null;
let unsubscribeCurrentUserDoc = null;
let unsubscribePermConfig = null;
let overdueRefreshTimer = null;
let isAuthReadyChecked = false;
let authGraceTimer = null;

// ============================================================================
// State สำหรับงานประจำหลัก: ตรวจเช็กความเรียบร้อยห้องเรียน (เชื่อม inspection.html)
// ============================================================================
const THAI_DAY_NAMES = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
let routineInspectionDate = new Date();
let masterRoomTemplateMap = {};
let currentRoutineReportData = null;
let routineForceAllRoomsScope = false;
let unsubscribeRoomTemplate = null;
let unsubscribeRoutineReport = null;

// DOM Elements
const openCreateTaskBtn = document.getElementById("openCreateTaskBtn");
const openManageLeadersBtn = document.getElementById("openManageLeadersBtn");
const taskFormModal = document.getElementById("taskFormModal");
const closeTaskFormModal = document.getElementById("closeTaskFormModal");
const cancelTaskFormBtn = document.getElementById("cancelTaskFormBtn");
const taskForm = document.getElementById("taskForm");
const assigneeSearchInput = document.getElementById("assigneeSearchInput");
const taskAssigneeMultiList = document.getElementById("taskAssigneeMultiList");
const selectedAssigneesCount = document.getElementById("selectedAssigneesCount");
const selectedAssigneesChipsBar = document.getElementById("selectedAssigneesChipsBar");
const selectAllAssigneesBtn = document.getElementById("selectAllAssigneesBtn");
const clearAllAssigneesBtn = document.getElementById("clearAllAssigneesBtn");

const manageLeadersModal = document.getElementById("manageLeadersModal");
const closeManageLeadersModal = document.getElementById("closeManageLeadersModal");
const doneManageLeadersBtn = document.getElementById("doneManageLeadersBtn");
const leaderSearchInput = document.getElementById("leaderSearchInput");
const leadersManageList = document.getElementById("leadersManageList");

const progressModal = document.getElementById("progressModal");
const closeProgressModal = document.getElementById("closeProgressModal");
const progressReportForm = document.getElementById("progressReportForm");
const progressPercentRange = document.getElementById("progressPercentRange");
const progressPercentNumber = document.getElementById("progressPercentNumber");
const progressPercentLabel = document.getElementById("progressPercentLabel");
const progressStatusSelect = document.getElementById("progressStatusSelect");
const confirmAcceptTaskBtn = document.getElementById("confirmAcceptTaskBtn");

const tasksListGrid = document.getElementById("tasksListGrid");
const taskSearchInput = document.getElementById("taskSearchInput");
const statusFilterTabs = document.getElementById("statusFilterTabs");

// ============================================================================
// 0. ระบบ Custom Popup Modal และ Image Lightbox Viewer
// ============================================================================
function showCustomPopup({
  title = "แจ้งเตือน",
  message = "",
  type = "info",
  confirmText = "ตกลง",
  cancelText = "",
  dangerConfirm = false
}) {
  return new Promise((resolve) => {
    let overlay = document.getElementById("tasksCustomPopupOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "tasksCustomPopupOverlay";
      overlay.className = "custom-popup-overlay";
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
      <div class="custom-popup-card" role="dialog" aria-modal="true">
        <div class="custom-popup-icon ${escapeHtml(type)}">
          <i class="fa-solid ${iconCls}"></i>
        </div>
        <h3 class="custom-popup-title">${escapeHtml(title)}</h3>
        <p class="custom-popup-message">${escapeHtml(message)}</p>
        <div class="custom-popup-actions">
          ${
            cancelText
              ? `<button type="button" class="btn btn-outline" id="customPopupCancelBtn">${escapeHtml(cancelText)}</button>`
              : ""
          }
          <button type="button" class="btn ${dangerConfirm ? "btn-danger-popup" : "btn-primary"}" id="customPopupConfirmBtn">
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
      if (e.key === "Escape") {
        closePopup(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        closePopup(true);
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    const confirmBtn = document.getElementById("customPopupConfirmBtn");
    const cancelBtn = document.getElementById("customPopupCancelBtn");

    if (confirmBtn) {
      confirmBtn.focus();
      confirmBtn.onclick = () => closePopup(true);
    }
    if (cancelBtn) {
      cancelBtn.onclick = () => closePopup(false);
    }
    overlay.onclick = (e) => {
      if (e.target === overlay && cancelText) {
        closePopup(false);
      }
    };
  });
}

function showPopupAlert(message, title = "แจ้งเตือน", type = "info") {
  return showCustomPopup({
    title,
    message,
    type,
    confirmText: "ตกลง"
  });
}

function showPopupConfirm(message, title = "ยืนยันการดำเนินการ", confirmText = "ยืนยัน", dangerConfirm = true) {
  return showCustomPopup({
    title,
    message,
    type: dangerConfirm ? "danger" : "warning",
    confirmText,
    cancelText: "ยกเลิก",
    dangerConfirm
  });
}

// เปิดดูรูปภาพขนาดใหญ่เมื่อคลิกรูปที่แนบในรายงาน
function openReportImageLightbox(imageSrc, captionText = "") {
  if (!imageSrc) return;
  let viewer = document.getElementById("reportImageLightboxOverlay");
  if (!viewer) {
    viewer = document.createElement("div");
    viewer.id = "reportImageLightboxOverlay";
    viewer.style.cssText = `
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.86);
      z-index: 99999;
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 20px;
      backdrop-filter: blur(4px);
    `;
    document.body.appendChild(viewer);
  }

  viewer.innerHTML = `
    <div style="position: relative; max-width: 92vw; max-height: 85vh; display: flex; flex-direction: column; align-items: center;">
      <button type="button" id="closeLightboxViewerBtn" style="
        position: absolute;
        top: -14px;
        right: -14px;
        width: 36px;
        height: 36px;
        border-radius: 50%;
        border: none;
        background: #ef4444;
        color: #fff;
        font-size: 1.1rem;
        cursor: pointer;
        box-shadow: 0 4px 12px rgba(0,0,0,0.4);
        display: flex;
        align-items: center;
        justify-content: center;
      " title="ปิดภาพ">&times;</button>
      <img src="${imageSrc}" alt="ภาพประกอบรายงาน" style="max-width: 90vw; max-height: 78vh; border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,0.5); object-fit: contain; background: #111;" />
      ${
        captionText
          ? `<div style="margin-top: 10px; color: #f1f5f9; font-size: 0.88rem; text-align: center; font-family: 'Kanit', sans-serif;">${escapeHtml(captionText)}</div>`
          : ""
      }
    </div>
  `;

  viewer.style.display = "flex";

  const closeViewer = () => {
    viewer.style.display = "none";
  };

  const closeBtn = document.getElementById("closeLightboxViewerBtn");
  if (closeBtn) closeBtn.onclick = closeViewer;
  viewer.onclick = (e) => {
    if (e.target === viewer) closeViewer();
  };
}

window.openReportImageLightbox = openReportImageLightbox;
window.showCustomPopup = showCustomPopup;
window.showPopupAlert = showPopupAlert;
window.showPopupConfirm = showPopupConfirm;

window.alert = function (rawMsg) {
  const text = String(rawMsg ?? "");
  let title = "แจ้งเตือน";
  let type = "info";

  if (/สำเร็จ|เรียบร้อย/.test(text)) {
    title = "ดำเนินการสำเร็จ";
    type = "success";
  } else if (/ผิดพลาด|ไม่สำเร็จ|ล้มเหลว|ไม่สามารถ|หมดอายุ/.test(text)) {
    title = "เกิดข้อผิดพลาด";
    type = "danger";
  } else if (/กรุณา|ไม่ครบ|โหมดดู|ไม่มีสิทธิ์/.test(text)) {
    title = "คำเตือน";
    type = "warning";
  }

  return showPopupAlert(text, title, type);
};

// ============================================================================
// ระบบอัปโหลด ย่อขนาด และจำกัดไฟล์รูปภาพรายงานความคืบหน้า
// ============================================================================
function compressAndResizeImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error("ไฟล์รูปภาพเสียหายหรือไม่รองรับ"));
      img.onload = () => {
        let { width, height } = img;
        const maxDim = REPORT_IMAGE_LIMITS.maxDimensionPx;

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        const compressedDataUrl = canvas.toDataURL("image/jpeg", REPORT_IMAGE_LIMITS.jpegQuality);
        const approxBytes = Math.round((compressedDataUrl.length * 3) / 4);
        const sizeKB = Math.max(1, Math.round(approxBytes / 1024));

        resolve({
          id: "img_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
          name: file.name || "report-image.jpg",
          dataUrl: compressedDataUrl,
          sizeKB
        });
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function ensureReportImageUploaderUI() {
  if (!progressReportForm) return;
  if (document.getElementById("reportImageUploadWrapper")) return;

  const noteInput = document.getElementById("progressNoteInput");
  const targetAnchor = noteInput ? (noteInput.closest(".form-group") || noteInput.parentElement) : null;

  const wrapper = document.createElement("div");
  wrapper.id = "reportImageUploadWrapper";
  wrapper.className = "form-group";
  wrapper.style.cssText = "margin-top: 12px;";
  wrapper.innerHTML = `
    <label style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; font-weight: 500; font-size: 0.9rem;">
      <span><i class="fa-regular fa-image" style="color: var(--primary-color);"></i> แนบรูปภาพประกอบรายงาน (ไม่บังคับ)</span>
      <span id="reportImageQuotaText" style="font-size: 0.78rem; color: var(--text-muted);">
        สูงสุด ${REPORT_IMAGE_LIMITS.maxCount} รูป (ไม่เกิน ${REPORT_IMAGE_LIMITS.maxFileSizeMB} MB/รูป)
      </span>
    </label>

    <input type="file" id="reportImagesFileInput" accept="image/jpeg,image/png,image/webp,image/gif" multiple style="display: none;" />

    <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
      <button type="button" id="triggerSelectReportImagesBtn" class="btn btn-outline" style="padding: 7px 14px; font-size: 0.84rem; display: inline-flex; align-items: center; gap: 6px;">
        <i class="fa-solid fa-camera"></i> เลือกรูปภาพจากเครื่อง
      </button>
      <span style="font-size: 0.78rem; color: var(--text-muted);">รองรับ JPG, PNG, WebP (บีบอัดอัตโนมัติ)</span>
    </div>

    <div id="reportImagesPreviewGrid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 10px; margin-top: 10px;"></div>
  `;

  if (targetAnchor && targetAnchor.parentElement === progressReportForm) {
    targetAnchor.insertAdjacentElement("afterend", wrapper);
  } else {
    const submitBtn = document.getElementById("submitProgressBtn");
    if (submitBtn && submitBtn.parentElement) {
      submitBtn.parentElement.insertAdjacentElement("beforebegin", wrapper);
    } else {
      progressReportForm.appendChild(wrapper);
    }
  }

  const fileInput = document.getElementById("reportImagesFileInput");
  const triggerBtn = document.getElementById("triggerSelectReportImagesBtn");

  if (triggerBtn && fileInput) {
    triggerBtn.onclick = () => {
      if (pendingReportImages.length >= REPORT_IMAGE_LIMITS.maxCount) {
        showPopupAlert(
          `แนบรูปภาพได้สูงสุด ${REPORT_IMAGE_LIMITS.maxCount} รูปต่อการรายงาน 1 ครั้ง\nหากต้องการเปลี่ยนรูป กรุณาลบรูปเดิมออกก่อน`,
          "ครบจำนวนรูปสูงสุดแล้ว",
          "warning"
        );
        return;
      }
      fileInput.value = "";
      fileInput.click();
    };

    fileInput.onchange = async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;

      const remainingSlots = REPORT_IMAGE_LIMITS.maxCount - pendingReportImages.length;
      if (files.length > remainingSlots) {
        await showPopupAlert(
          `คุณเลือก ${files.length} รูป แต่เหลือโควตาอีก ${remainingSlots} รูป (จำกัดสูงสุด ${REPORT_IMAGE_LIMITS.maxCount} รูปต่อรายงาน)\nระบบจะนำเข้าเฉพาะ ${remainingSlots} รูปแรก`,
          "จำกัดจำนวนรูปภาพ",
          "warning"
        );
      }

      const filesToProcess = files.slice(0, remainingSlots);
      const maxBytes = REPORT_IMAGE_LIMITS.maxFileSizeMB * 1024 * 1024;
      const warnings = [];

      if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> กำลังประมวลผลรูป...`;
      }

      try {
        for (const f of filesToProcess) {
          if (!f.type || !f.type.startsWith("image/")) {
            warnings.push(`• "${f.name}" ไม่ใช่ไฟล์รูปภาพ`);
            continue;
          }
          if (f.size > maxBytes) {
            const sizeMB = (f.size / (1024 * 1024)).toFixed(1);
            warnings.push(`• "${f.name}" มีขนาด ${sizeMB} MB (เกินกำหนด ${REPORT_IMAGE_LIMITS.maxFileSizeMB} MB)`);
            continue;
          }

          try {
            const compressed = await compressAndResizeImageFile(f);
            const currentTotalKB = pendingReportImages.reduce((sum, item) => sum + item.sizeKB, 0);
            if (currentTotalKB + compressed.sizeKB > REPORT_IMAGE_LIMITS.maxTotalPayloadKB) {
              warnings.push(`• "${f.name}" ทำให้ขนาดข้อมูลรวมเกินขีดจำกัดต่อรายงาน`);
              continue;
            }
            pendingReportImages.push(compressed);
          } catch (err) {
            warnings.push(`• "${f.name}" (${err.message})`);
          }
        }
      } finally {
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.innerHTML = `<i class="fa-solid fa-camera"></i> เลือกรูปภาพจากเครื่อง`;
        }
        renderPendingReportImagesPreview();
      }

      if (warnings.length > 0) {
        await showPopupAlert(
          `มีบางไฟล์ที่ไม่สามารถแนบได้:\n${warnings.join("\n")}`,
          "ข้อจำกัดไฟล์รูปภาพ",
          "warning"
        );
      }
    };
  }
}

function renderPendingReportImagesPreview() {
  const grid = document.getElementById("reportImagesPreviewGrid");
  const quotaText = document.getElementById("reportImageQuotaText");
  if (quotaText) {
    quotaText.textContent = `แนบแล้ว ${pendingReportImages.length}/${REPORT_IMAGE_LIMITS.maxCount} รูป (ไม่เกิน ${REPORT_IMAGE_LIMITS.maxFileSizeMB} MB/รูป)`;
  }
  if (!grid) return;

  if (pendingReportImages.length === 0) {
    grid.innerHTML = "";
    return;
  }

  grid.innerHTML = pendingReportImages
    .map(
      (imgItem, idx) => `
      <div style="position: relative; border-radius: 8px; overflow: hidden; border: 1px solid var(--border-color); background: rgba(0,0,0,0.2); aspect-ratio: 1 / 1;">
        <img src="${imgItem.dataUrl}" alt="${escapeHtml(imgItem.name)}" data-preview-idx="${idx}" style="width: 100%; height: 100%; object-fit: cover; cursor: zoom-in; display: block;" />
        <span style="position: absolute; bottom: 4px; left: 4px; background: rgba(0,0,0,0.68); color: #fff; font-size: 0.68rem; padding: 1px 5px; border-radius: 4px;">
          ${imgItem.sizeKB} KB
        </span>
        <button type="button" data-remove-img-id="${escapeHtml(imgItem.id)}" style="
          position: absolute;
          top: 4px;
          right: 4px;
          width: 22px;
          height: 22px;
          border-radius: 50%;
          border: none;
          background: rgba(239, 68, 68, 0.92);
          color: #fff;
          font-size: 0.78rem;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
        " title="ลบรูปนี้">&times;</button>
      </div>
    `
    )
    .join("");

  grid.querySelectorAll("img[data-preview-idx]").forEach((imgEl) => {
    imgEl.onclick = () => {
      const item = pendingReportImages[Number(imgEl.dataset.previewIdx)];
      if (item) openReportImageLightbox(item.dataUrl, item.name);
    };
  });

  grid.querySelectorAll("button[data-remove-img-id]").forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.removeImgId;
      pendingReportImages = pendingReportImages.filter((x) => x.id !== id);
      renderPendingReportImagesPreview();
    };
  });
}

function resetPendingReportImages() {
  pendingReportImages = [];
  const fileInput = document.getElementById("reportImagesFileInput");
  if (fileInput) fileInput.value = "";
  renderPendingReportImagesPreview();
}

function renderReportImagesGalleryHtml(imagesList, captionPrefix = "") {
  if (!Array.isArray(imagesList) || imagesList.length === 0) return "";
  const validImgs = imagesList.filter((item) => typeof item === "string" && item.startsWith("data:image/"));
  if (validImgs.length === 0) return "";

  const thumbsHtml = validImgs
    .map(
      (src, idx) => `
      <img
        src="${src}"
        alt="ภาพประกอบ ${idx + 1}"
        class="report-attachment-thumb"
        data-caption="${escapeHtml(`${captionPrefix} (ภาพที่ ${idx + 1}/${validImgs.length})`)}"
        style="width: 64px; height: 64px; object-fit: cover; border-radius: 7px; border: 1px solid var(--border-color); cursor: zoom-in; transition: transform 0.15s ease;"
        title="คลิกเพื่อขยายดูภาพขนาดใหญ่"
      />
    `
    )
    .join("");

  return `
    <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px;">
      ${thumbsHtml}
    </div>
  `;
}

// ============================================================================
// 1. ระบบตรวจสอบโหมดดูอย่างเดียว (Impersonation) และสิทธิ์การใช้งาน (รวม Sub-Permissions)
// ============================================================================
function isImpersonatingMode() {
  return (
    localStorage.getItem("isImpersonating") === "true" ||
    sessionStorage.getItem("isImpersonating") === "true" ||
    Boolean(localStorage.getItem("impersonatedUserId"))
  );
}

function getEffectivePermissions() {
  if (currentUserProfile?.permissions && typeof currentUserProfile.permissions === "object") {
    return currentUserProfile.permissions;
  }
  try {
    return JSON.parse(localStorage.getItem("userPermissions") || "{}") || {};
  } catch (_) {
    return {};
  }
}

function hasSubPermission(keys = []) {
  const perms = getEffectivePermissions();
  const subPerms =
    currentUserProfile?.serviceSubPermissions && typeof currentUserProfile.serviceSubPermissions === "object"
      ? currentUserProfile.serviceSubPermissions
      : {};

  for (const key of keys) {
    if (perms[key] === true || subPerms[key] === true) return true;
    for (const [k, v] of Object.entries(perms)) {
      if (v === true && (k === key || k.endsWith(`:${key}`) || k.endsWith(`_${key}`))) return true;
    }
    for (const [k, v] of Object.entries(subPerms)) {
      if (v === true && (k === key || k.endsWith(`:${key}`) || k.endsWith(`_${key}`))) return true;
    }
  }
  return false;
}

function isAdminUser() {
  return currentUserRole === "admin" && !isImpersonatingMode();
}

function isApprovedAccount() {
  return currentUserProfile?.isApproved !== false && currentUserProfile?.isSuspended !== true;
}

function isTaskLeaderUser() {
  if (currentUserRole === "admin") return false;
  if (!isApprovedAccount()) return false;
  return hasSubPermission(["canAssignTasks", "canManageTasks", "tasks_manage", "manage"]);
}

function canCreateTasks() {
  if (isImpersonatingMode()) return false;
  if (currentUserRole === "admin") return true;
  if (!isApprovedAccount()) return false;
  return (
    isTaskLeaderUser() ||
    hasSubPermission(["canCreateTask", "canCreateTasks", "tasks_create", "create", "add"])
  );
}

function canEditTasks() {
  if (isImpersonatingMode()) return false;
  if (currentUserRole === "admin") return true;
  if (!isApprovedAccount()) return false;
  return (
    isTaskLeaderUser() ||
    hasSubPermission(["canEditTask", "canEditTasks", "tasks_edit", "edit", "update"])
  );
}

function canDeleteTasks() {
  if (isImpersonatingMode()) return false;
  if (currentUserRole === "admin") return true;
  if (!isApprovedAccount()) return false;
  return (
    isTaskLeaderUser() ||
    hasSubPermission(["canDeleteTask", "canDeleteTasks", "tasks_delete", "delete", "remove"])
  );
}

function canViewAllTasks() {
  if (currentUserRole === "admin") return true;
  if (!isApprovedAccount()) return false;
  return (
    isTaskLeaderUser() ||
    canCreateTasks() ||
    canEditTasks() ||
    canDeleteTasks() ||
    hasSubPermission(["canViewAllTasks", "tasks_view_all", "view_all"])
  );
}

function canAssignOrManageTasks() {
  if (isImpersonatingMode()) return false;
  return isAdminUser() || canCreateTasks() || canEditTasks() || canDeleteTasks();
}

function canViewAllInspectionRooms() {
  if (currentUserRole === "admin") return true;
  const servicePerms =
    currentUserProfile?.servicePermissions &&
    typeof currentUserProfile.servicePermissions.inspection === "object"
      ? currentUserProfile.servicePermissions.inspection
      : {};
  if (typeof servicePerms.canViewAllRooms === "boolean") {
    return servicePerms.canViewAllRooms;
  }
  return hasSubPermission(["canViewAllRooms", "inspection:canViewAllRooms"]);
}

function canViewPastInspectionReports() {
  if (currentUserRole === "admin") return true;
  const servicePerms =
    currentUserProfile?.servicePermissions &&
    typeof currentUserProfile.servicePermissions.inspection === "object"
      ? currentUserProfile.servicePermissions.inspection
      : {};
  if (typeof servicePerms.canViewReports === "boolean") {
    return servicePerms.canViewReports;
  }
  const perms = getEffectivePermissions();
  if (typeof perms.canViewReports === "boolean") {
    return perms.canViewReports;
  }
  return true;
}

function getPermissionGroupBadgeHtml(userObj) {
  if (!userObj) return "";
  if (userObj.role === "admin") {
    return `<span class="perm-group-pill" style="--pill-color: #f1c40f;"><i class="fa-solid fa-crown"></i> สิทธิ์เต็มทุกระบบ</span>`;
  }
  const tplName = (userObj.permissionTemplateName || "").trim();
  if (!tplName || tplName === "กำหนดเอง") {
    return `<span class="perm-group-pill custom"><i class="fa-solid fa-sliders"></i> กำหนดสิทธิ์เอง</span>`;
  }
  const color =
    permissionTemplatesMap[tplName]?.color ||
    DEFAULT_TEMPLATE_COLORS[tplName] ||
    "#319795";

  return `<span class="perm-group-pill" style="--pill-color: ${escapeHtml(color)};"><span class="perm-group-dot"></span> ${escapeHtml(tplName)}</span>`;
}

function isUserAssignedToTask(task) {
  if (!task) return false;
  const uids = getTaskAssigneeUids(task);
  const names = getTaskAssigneeNames(task);
  return (
    (currentUserUid && uids.includes(currentUserUid)) ||
    (currentUserName && names.includes(currentUserName))
  );
}

function getTaskAssigneeUids(task) {
  if (Array.isArray(task.assigneeUids) && task.assigneeUids.length > 0) {
    return task.assigneeUids.filter(Boolean);
  }
  return task.assigneeUid ? [task.assigneeUid] : [];
}

function getTaskAssigneeNames(task) {
  if (Array.isArray(task.assigneeNames) && task.assigneeNames.length > 0) {
    return task.assigneeNames.filter(Boolean);
  }
  return task.assigneeName ? [task.assigneeName] : [];
}

function blockImpersonationAction(actionText = "แก้ไขหรือส่งรายงาน") {
  if (!isImpersonatingMode()) return false;
  showPopupAlert(
    `ไม่สามารถ${actionText}ในนามบัญชีนี้ได้ เนื่องจากกำลังใช้งานในโหมดดูอย่างเดียว`,
    "โหมดดูในฐานะผู้ใช้อื่น",
    "warning"
  );
  return true;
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
          localStorage.setItem(
            "assignedRooms",
            typeof backup.assignedRooms === "string"
              ? backup.assignedRooms
              : JSON.stringify(backup.assignedRooms)
          );
        }
        if (backup.userPermissions !== undefined) {
          localStorage.setItem(
            "userPermissions",
            typeof backup.userPermissions === "string"
              ? backup.userPermissions
              : JSON.stringify(backup.userPermissions)
          );
        }
        if (backup.allowedServices !== undefined) {
          localStorage.setItem(
            "allowedServices",
            typeof backup.allowedServices === "string"
              ? backup.allowedServices
              : JSON.stringify(backup.allowedServices)
          );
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
        localStorage.setItem(
          "assignedRooms",
          JSON.stringify(Array.isArray(adminProfile.assignedRooms) ? adminProfile.assignedRooms : [])
        );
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
  sessionStorage.removeItem("isImpersonating");
  localStorage.removeItem("impersonatedUserId");
  localStorage.removeItem("adminBackupSession");

  window.location.href = "admin.html";
}

function ensureImpersonationBanner() {
  const existingBanner =
    document.getElementById("impersonationBanner") ||
    document.querySelector(".impersonation-banner");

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
// 2. งานประจำหลัก: ระบบเชื่อมข้อมูลตรวจห้องเรียนประจำวัน (inspection.html)
// ============================================================================
function getRoutineDateKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isSameCalendarDay(d1, d2) {
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

function isDateEarlierThanToday(targetDate) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const check = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
  return check.getTime() < today.getTime();
}

function formatRoutineRoomDisplayName(rawName) {
  const clean = String(rawName || "").trim();
  if (!clean) return "";
  return clean.startsWith("ห้อง") ? clean : `ห้อง ${clean}`;
}

function normalizeRoomCode(rawName) {
  return String(rawName || "")
    .trim()
    .replace(/^ห้อง\s*/g, "")
    .trim()
    .toUpperCase();
}

function getUserAssignedRoomsList() {
  if (Array.isArray(currentUserProfile?.assignedRooms)) {
    return currentUserProfile.assignedRooms.filter(Boolean);
  }
  try {
    const parsed = JSON.parse(localStorage.getItem("assignedRooms") || "[]");
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch (_) {
    return [];
  }
}

function getUserNoAssignedRoomsFlag() {
  if (typeof currentUserProfile?.noAssignedRooms === "boolean") {
    return currentUserProfile.noAssignedRooms && getUserAssignedRoomsList().length === 0;
  }
  return localStorage.getItem("noAssignedRooms") === "true" && getUserAssignedRoomsList().length === 0;
}

function startListeningRoomTemplateForRoutine() {
  if (unsubscribeRoomTemplate) unsubscribeRoomTemplate();
  unsubscribeRoomTemplate = onSnapshot(
    doc(db, "settings", "room_template"),
    (snap) => {
      if (snap.exists() && snap.data().rooms && typeof snap.data().rooms === "object") {
        masterRoomTemplateMap = snap.data().rooms;
      } else {
        masterRoomTemplateMap = {};
      }
      renderRoutineInspectionCard();
    },
    (err) => {
      console.warn("Listen room_template for routine warning:", err);
    }
  );
}

function startListeningRoutineInspectionReport(dateObj) {
  if (unsubscribeRoutineReport) unsubscribeRoutineReport();
  const dateKey = getRoutineDateKey(dateObj);
  unsubscribeRoutineReport = onSnapshot(
    doc(db, "reports", dateKey),
    (snap) => {
      if (snap.exists()) {
        currentRoutineReportData = snap.data();
      } else {
        currentRoutineReportData = null;
      }
      renderRoutineInspectionCard();
    },
    (err) => {
      console.warn("Listen routine report warning:", err);
      currentRoutineReportData = null;
      renderRoutineInspectionCard();
    }
  );
}

function getRoutineTargetRooms() {
  const reportRooms =
    currentRoutineReportData?.rooms && typeof currentRoutineReportData.rooms === "object"
      ? currentRoutineReportData.rooms
      : {};

  // รวมรายการห้องจาก template หลัก และรายงานของวันนั้น
  const mergedRoomsMap = {};
  Object.entries(masterRoomTemplateMap || {}).forEach(([id, r]) => {
    mergedRoomsMap[id] = { id, ...r, ...(reportRooms[id] || {}) };
  });
  Object.entries(reportRooms).forEach(([id, r]) => {
    if (!mergedRoomsMap[id]) {
      mergedRoomsMap[id] = { id, ...r };
    }
  });

  const allRoomsSorted = Object.values(mergedRoomsMap).sort((a, b) => {
    const nameA = a.name || a.id || "";
    const nameB = b.name || b.id || "";
    const numA = parseInt((nameA.match(/\d+/) || [0])[0], 10);
    const numB = parseInt((nameB.match(/\d+/) || [0])[0], 10);
    if (numA !== numB) return numA - numB;
    return nameA.localeCompare(nameB, "th", { numeric: true, sensitivity: "base" });
  });

  const assignedList = getUserAssignedRoomsList();
  const noAssignedFlag = getUserNoAssignedRoomsFlag();
  const allowAllRooms = canViewAllInspectionRooms();

  const toggleScopeBtn = document.getElementById("routineToggleScopeBtn");
  const scopeBadge = document.getElementById("routineScopeBadge");

  // หากมีทั้งสิทธิ์ดูทุกห้องและมีห้องส่วนตัว สามารถสลับดูระหว่าง "ห้องของฉัน" กับ "ทุกห้องในโรงเรียน" ได้
  if (toggleScopeBtn) {
    if (allowAllRooms && assignedList.length > 0 && allRoomsSorted.length > 0) {
      toggleScopeBtn.style.display = "inline-flex";
      const labelSpan = toggleScopeBtn.querySelector("span");
      if (labelSpan) {
        labelSpan.textContent = routineForceAllRoomsScope
          ? `ดูเฉพาะห้องของฉัน (${assignedList.length} ห้อง)`
          : `ดูภาพรวมทุกห้อง (${allRoomsSorted.length} ห้อง)`;
      }
    } else {
      toggleScopeBtn.style.display = "none";
      routineForceAllRoomsScope = false;
    }
  }

  // กรณีแอดมินหรือผู้บริหารที่ไม่ได้ระบุห้องดูแลส่วนตัว แต่มีสิทธิ์ดูทุกห้อง -> แสดงทุกห้องในโรงเรียน
  if (allowAllRooms && (assignedList.length === 0 || routineForceAllRoomsScope)) {
    if (scopeBadge) {
      scopeBadge.innerHTML = `<i class="fa-solid fa-building"></i> ภาพรวมทุกห้องในโรงเรียน (${allRoomsSorted.length} ห้อง)`;
    }
    return {
      rooms: allRoomsSorted,
      isNoAssignedMode: false,
      scopeMode: "all"
    };
  }

  if (scopeBadge) {
    scopeBadge.innerHTML = `<i class="fa-solid fa-user-check"></i> ห้องที่ฉันรับผิดชอบดูแล`;
  }

  if (noAssignedFlag && assignedList.length === 0) {
    return {
      rooms: [],
      isNoAssignedMode: true,
      scopeMode: "none"
    };
  }

  const normalizedAssignedSet = new Set(assignedList.map((code) => normalizeRoomCode(code)));
  const matchedRooms = allRoomsSorted.filter((room) => {
    const rCode = normalizeRoomCode(room.name || room.id);
    const idCode = normalizeRoomCode(room.id);
    return normalizedAssignedSet.has(rCode) || normalizedAssignedSet.has(idCode);
  });

  // กรณีผู้ใช้ระบุเลขห้องไว้ในโปรไฟล์ แต่ยังไม่มีห้องนั้นใน room_template
  assignedList.forEach((rawAssigned) => {
    const code = normalizeRoomCode(rawAssigned);
    const alreadyExists = matchedRooms.some(
      (r) => normalizeRoomCode(r.name || r.id) === code || normalizeRoomCode(r.id) === code
    );
    if (!alreadyExists && code) {
      matchedRooms.push({
        id: `custom_${code}`,
        name: formatRoutineRoomDisplayName(rawAssigned),
        items: {}
      });
    }
  });

  return {
    rooms: matchedRooms,
    isNoAssignedMode: false,
    scopeMode: "mine"
  };
}

function getSingleRoomCheckedItemsCount(room) {
  if (!room || !room.items) return 0;
  let count = 0;
  if (room.items.light?.closed !== null && room.items.light?.closed !== undefined) count++;
  if (room.items.breaker?.closed !== null && room.items.breaker?.closed !== undefined) count++;
  if (room.items.air?.closed !== null && room.items.air?.closed !== undefined) count++;
  return count;
}

function renderRoutineInspectionCard() {
  const sectionEl = document.getElementById("routineInspectionSection");
  if (!sectionEl) return;

  const dateKey = getRoutineDateKey(routineInspectionDate);
  const dayOfWeek = routineInspectionDate.getDay(); // 0 = อาทิตย์, 6 = เสาร์
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
  const isToday = isSameCalendarDay(routineInspectionDate, new Date());

  const dayName = THAI_DAY_NAMES[dayOfWeek];
  const dd = String(routineInspectionDate.getDate()).padStart(2, "0");
  const mm = String(routineInspectionDate.getMonth() + 1).padStart(2, "0");
  const yyyyBE = routineInspectionDate.getFullYear() + 543;

  const dateTextEl = document.getElementById("routineDateText");
  if (dateTextEl) {
    dateTextEl.textContent = `${isToday ? "วันนี้ • " : ""}${dayName} ${dd}/${mm}/${yyyyBE}`;
  }

  // ปรับปุ่มย้อนวันหากไม่มีสิทธิ์ดูข้อมูลย้อนหลัง
  const prevBtn = document.getElementById("routinePrevDateBtn");
  if (prevBtn) {
    const prevDate = new Date(routineInspectionDate);
    prevDate.setDate(prevDate.getDate() - 1);
    const blockedPrev = !canViewPastInspectionReports() && isDateEarlierThanToday(prevDate);
    prevBtn.style.opacity = blockedPrev ? "0.4" : "1";
    prevBtn.title = blockedPrev ? "คุณไม่มีสิทธิ์ดูข้อมูลย้อนหลัง" : "วันก่อนหน้า";
  }

  // ปรับป้ายแสดงประเภทวัน (จันทร์–ศุกร์ vs เสาร์–อาทิตย์)
  const dayTypeBadge = document.getElementById("routineDayTypeBadge");
  if (dayTypeBadge) {
    if (isWeekend) {
      dayTypeBadge.className = "routine-day-pill weekend";
      dayTypeBadge.innerHTML = `<i class="fa-solid fa-mug-hot"></i> วันหยุดเสาร์–อาทิตย์ (วันพิเศษ • ไม่บังคับ)`;
    } else {
      dayTypeBadge.className = "routine-day-pill weekday";
      dayTypeBadge.innerHTML = `<i class="fa-solid fa-calendar-week"></i> จันทร์–ศุกร์ (หากเป็นวันหยุดราชการไม่บังคับ)`;
    }
  }

  // อัปเดตลิงก์ไปหน้าตรวจห้องเรียนพร้อมส่งวันที่ไปด้วย
  const goBtn = document.getElementById("goToInspectionPageBtn");
  const goBtnLabel = document.getElementById("goToInspectionBtnLabel");
  if (goBtn) {
    goBtn.href = `inspection.html?date=${dateKey}`;
  }

  const { rooms: targetRooms, isNoAssignedMode } = getRoutineTargetRooms();
  const isDaySavedCompleted = currentRoutineReportData?.isCompleted === true;
  const completedTimeStr = currentRoutineReportData?.completedTime || "";

  const totalRooms = targetRooms.length;
  let doneRooms = 0;
  let partialRooms = 0;

  targetRooms.forEach((room) => {
    const checkedItems = getSingleRoomCheckedItemsCount(room);
    if (checkedItems === 3) {
      doneRooms++;
    } else if (checkedItems > 0) {
      partialRooms++;
    }
  });

  const remainRooms = Math.max(0, totalRooms - doneRooms);
  const percent = totalRooms > 0 ? Math.round((doneRooms / totalRooms) * 100) : 0;

  const totalEl = document.getElementById("routineTotalRoomsCount");
  const doneEl = document.getElementById("routineDoneRoomsCount");
  const remainEl = document.getElementById("routineRemainRoomsCount");
  const subCountEl = document.getElementById("routineRoomsSubCount");

  if (totalEl) totalEl.textContent = totalRooms;
  if (doneEl) doneEl.textContent = doneRooms;
  if (remainEl) remainEl.textContent = remainRooms;
  if (subCountEl) subCountEl.textContent = `ตรวจเสร็จแล้ว ${doneRooms}/${totalRooms} ห้อง`;

  const progressSummaryEl = document.getElementById("routineProgressSummaryText");
  const progressPercentEl = document.getElementById("routineProgressPercentText");
  const progressFillEl = document.getElementById("routineProgressFill");

  if (progressSummaryEl) {
    if (totalRooms === 0) {
      progressSummaryEl.textContent = isNoAssignedMode
        ? "ตั้งค่าเป็นไม่มีห้องที่ต้องรับผิดชอบ"
        : "ยังไม่ได้กำหนดห้องเรียนที่รับผิดชอบ";
    } else {
      progressSummaryEl.textContent = `มีทั้งหมด ${totalRooms} ห้อง • ตรวจเสร็จแล้ว ${doneRooms} ห้อง${
        partialRooms > 0 ? ` (ตรวจค้างบางรายการ ${partialRooms} ห้อง)` : ""
      }`;
    }
  }
  if (progressPercentEl) progressPercentEl.textContent = `${percent}%`;
  if (progressFillEl) {
    progressFillEl.style.width = `${percent}%`;
    progressFillEl.className = "routine-progress-fill";
    if (isDaySavedCompleted) {
      progressFillEl.classList.add("is-saved-done");
    } else if (totalRooms > 0 && doneRooms === totalRooms) {
      progressFillEl.classList.add("is-awaiting-save");
    } else if (doneRooms > 0 || partialRooms > 0) {
      progressFillEl.classList.add("is-partial");
    }
  }

  // ประเมินสถานะหลัก (ไม่มีสถานะ "ล่าช้า" เด็ดขาด!)
  const overallBadge = document.getElementById("routineOverallStatusBadge");
  const saveBox = document.getElementById("routineSaveStatusBox");
  const saveIcon = document.getElementById("routineSaveStatusIcon");
  const saveText = document.getElementById("routineSaveStatusText");
  const cardEl = document.getElementById("routineInspectionCard");

  if (cardEl) {
    cardEl.classList.remove("state-completed", "state-awaiting-save", "state-incomplete", "state-not-inspected");
  }

  if (isDaySavedCompleted) {
    // 1. กดปุ่ม "บันทึกตรวจเสร็จสิ้น" แล้ว -> เสร็จสมบูรณ์
    if (cardEl) cardEl.classList.add("state-completed");
    if (overallBadge) {
      overallBadge.className = "routine-status-badge status-completed";
      overallBadge.innerHTML = `<i class="fa-solid fa-circle-check"></i> เสร็จสิ้นแล้ว (บันทึกเรียบร้อย)`;
    }
    if (saveBox && saveIcon && saveText) {
      saveBox.className = "routine-save-status-box state-saved";
      saveIcon.className = "fa-solid fa-circle-check";
      saveText.innerHTML = `<strong>สถานะการบันทึก: บันทึกตรวจเสร็จสิ้นแล้ว</strong>${
        completedTimeStr ? ` (เวลา ${escapeHtml(completedTimeStr)})` : ""
      }`;
    }
    if (goBtnLabel) goBtnLabel.textContent = "ดูผลการตรวจห้องเรียน";
  } else if (totalRooms > 0 && doneRooms === totalRooms) {
    // 2. ตรวจครบทุกห้อง 100% แล้ว แต่ "ยังไม่กดบันทึก" -> งานยังไม่ถือว่าเสร็จ!
    if (cardEl) cardEl.classList.add("state-awaiting-save");
    if (overallBadge) {
      overallBadge.className = "routine-status-badge status-awaiting-save";
      overallBadge.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> ยังไม่กดบันทึก (ตรวจครบ 100%)`;
    }
    if (saveBox && saveIcon && saveText) {
      saveBox.className = "routine-save-status-box state-warning-save";
      saveIcon.className = "fa-solid fa-triangle-exclamation";
      saveText.innerHTML = `<strong>ตรวจครบทุกห้องแล้ว (100%) แต่ "ยังไม่ได้กดบันทึกตรวจเสร็จสิ้น"</strong> — งานนี้ยังไม่ถือว่าเสร็จ กรุณากดปุ่มบันทึกในหน้าตรวจห้องเรียน`;
    }
    if (goBtnLabel) goBtnLabel.textContent = "ไปกดบันทึกตรวจเสร็จสิ้น";
  } else if (doneRooms > 0 || partialRooms > 0) {
    // 3. ตรวจไปบางห้องแต่ยังไม่ครบ -> "ตรวจไม่เสร็จ" (ไม่มีสถานะล่าช้า)
    if (cardEl) cardEl.classList.add("state-incomplete");
    if (overallBadge) {
      overallBadge.className = "routine-status-badge status-incomplete";
      overallBadge.innerHTML = `<i class="fa-solid fa-list-check"></i> ตรวจไม่เสร็จ (${doneRooms}/${totalRooms} ห้อง)`;
    }
    if (saveBox && saveIcon && saveText) {
      saveBox.className = "routine-save-status-box state-unsaved";
      saveIcon.className = "fa-solid fa-clock";
      saveText.innerHTML = `<strong>สถานะการบันทึก: ยังไม่ได้บันทึก</strong> — ตรวจเสร็จแล้ว ${doneRooms} จาก ${totalRooms} ห้อง (คงเหลืออีก ${remainRooms} ห้อง)`;
    }
    if (goBtnLabel) goBtnLabel.textContent = `ไปตรวจห้องเรียนต่อ (เหลือ ${remainRooms} ห้อง)`;
  } else {
    // 4. ยังไม่ได้ตรวจเลย -> "ไม่ได้ตรวจ" (ถ้าเสาร์-อาทิตย์ระบุว่าเป็นวันหยุดไม่บังคับ)
    if (cardEl) cardEl.classList.add("state-not-inspected");
    if (overallBadge) {
      overallBadge.className = "routine-status-badge status-not-inspected";
      overallBadge.innerHTML = isWeekend
        ? `<i class="fa-solid fa-calendar-day"></i> ไม่ได้ตรวจ (วันหยุดไม่บังคับ)`
        : `<i class="fa-regular fa-circle-xmark"></i> ไม่ได้ตรวจ`;
    }
    if (saveBox && saveIcon && saveText) {
      saveBox.className = "routine-save-status-box state-unsaved";
      saveIcon.className = "fa-solid fa-circle-info";
      if (totalRooms === 0) {
        saveText.innerHTML = isNoAssignedMode
          ? `บัญชีของคุณตั้งค่าเป็น <strong>"ไม่มีห้องที่ต้องรับผิดชอบ"</strong> (หากมีห้องดูแล สามารถเพิ่มได้ที่ปุ่ม ตั้งค่า)`
          : `ยังไม่มีรายการห้องเรียนที่ระบุในโปรไฟล์ของคุณ (สามารถเลือกห้องที่รับผิดชอบได้ที่ปุ่ม <strong>ตั้งค่า</strong>)`;
      } else if (isWeekend) {
        saveText.innerHTML = `<strong>สถานะการบันทึก: ยังไม่ได้บันทึก (ไม่ได้ตรวจ)</strong> — วันเสาร์–อาทิตย์เป็นวันหยุดปกติ ไม่บังคับตรวจ (ยกเว้นกรณีมีกิจกรรมพิเศษ)`;
      } else {
        saveText.innerHTML = `<strong>สถานะการบันทึก: ยังไม่ได้บันทึก (ไม่ได้ตรวจ)</strong> — มีห้องที่ต้องตรวจทั้งหมด ${totalRooms} ห้อง (หากตรงกับวันหยุดราชการถือเป็นวันหยุด ไม่มีสถานะล่าช้า)`;
      }
    }
    if (goBtnLabel) goBtnLabel.textContent = "ไปหน้าตรวจห้องเรียน";
  }

  // แสดงชิปสถานะรายห้อง
  const chipsContainer = document.getElementById("routineRoomsChipsContainer");
  if (chipsContainer) {
    if (targetRooms.length === 0) {
      chipsContainer.innerHTML = `
        <div class="routine-empty-rooms">
          <span>${isNoAssignedMode ? "ไม่มีห้องเรียนในความรับผิดชอบ" : "ยังไม่ได้เลือกห้องเรียนที่รับผิดชอบ"}</span>
          <button type="button" id="routineOpenSettingsQuickBtn" class="mini-pill-btn" style="margin-left: 6px;">
            <i class="fa-solid fa-gear"></i> ตั้งค่าห้องดูแล
          </button>
        </div>
      `;
      const quickSettingsBtn = document.getElementById("routineOpenSettingsQuickBtn");
      if (quickSettingsBtn) {
        quickSettingsBtn.onclick = () => document.getElementById("settingsBtn")?.click();
      }
    } else {
      chipsContainer.innerHTML = targetRooms
        .map((room) => {
          const rName = formatRoutineRoomDisplayName(room.name || room.id);
          const checkedCount = getSingleRoomCheckedItemsCount(room);
          let chipCls = "room-pending";
          let statusIcon = `<i class="fa-regular fa-circle"></i>`;
          let countTag = `0/3`;

          if (checkedCount === 3) {
            chipCls = "room-done";
            statusIcon = `<i class="fa-solid fa-circle-check"></i>`;
            countTag = isDaySavedCompleted ? "บันทึกแล้ว" : "ครบ 3/3";
          } else if (checkedCount > 0) {
            chipCls = "room-partial";
            statusIcon = `<i class="fa-solid fa-circle-half-stroke"></i>`;
            countTag = `${checkedCount}/3`;
          }

          return `
            <a href="inspection.html?date=${dateKey}" class="routine-room-chip ${chipCls}" title="คลิกเพื่อไปตรวจ ${escapeHtml(rName)}">
              ${statusIcon}
              <span>${escapeHtml(rName)}</span>
              <span class="room-chip-sub">${countTag}</span>
            </a>
          `;
        })
        .join("");
    }
  }
}

function bindRoutineInspectionEvents() {
  const prevBtn = document.getElementById("routinePrevDateBtn");
  const nextBtn = document.getElementById("routineNextDateBtn");
  const todayBtn = document.getElementById("routineTodayBtn");
  const toggleScopeBtn = document.getElementById("routineToggleScopeBtn");

  if (prevBtn) {
    prevBtn.onclick = async () => {
      const target = new Date(routineInspectionDate);
      target.setDate(target.getDate() - 1);
      if (!canViewPastInspectionReports() && isDateEarlierThanToday(target)) {
        await showPopupAlert(
          "คุณไม่มีสิทธิ์ดูข้อมูลการตรวจห้องเรียนย้อนหลัง (ดูได้เฉพาะวันที่ปัจจุบัน)",
          "จำกัดสิทธิ์การดูย้อนหลัง",
          "warning"
        );
        return;
      }
      routineInspectionDate = target;
      startListeningRoutineInspectionReport(routineInspectionDate);
      renderRoutineInspectionCard();
    };
  }

  if (nextBtn) {
    nextBtn.onclick = () => {
      const target = new Date(routineInspectionDate);
      target.setDate(target.getDate() + 1);
      routineInspectionDate = target;
      startListeningRoutineInspectionReport(routineInspectionDate);
      renderRoutineInspectionCard();
    };
  }

  if (todayBtn) {
    todayBtn.onclick = () => {
      routineInspectionDate = new Date();
      startListeningRoutineInspectionReport(routineInspectionDate);
      renderRoutineInspectionCard();
    };
  }

  if (toggleScopeBtn) {
    toggleScopeBtn.onclick = () => {
      routineForceAllRoomsScope = !routineForceAllRoomsScope;
      renderRoutineInspectionCard();
    };
  }
}

// ============================================================================
// 3. เชื่อมต่อธีม มืด/สว่าง สีหลัก และโปรไฟล์ร่วมกับ settings_modal.js
// ============================================================================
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
  syncAppearanceBetweenNavAndModal();

  const settingsModalEl = document.getElementById("settingsModal");
  if (settingsModalEl) {
    const settingsObserver = new MutationObserver(() => {
      if (
        isImpersonatingMode() &&
        (settingsModalEl.classList.contains("active") ||
          (settingsModalEl.style.display && settingsModalEl.style.display !== "none"))
      ) {
        settingsModalEl.classList.remove("active");
        settingsModalEl.style.display = "none";
      }
    });
    settingsObserver.observe(settingsModalEl, { attributes: true, attributeFilter: ["style", "class"] });
  }

  if (window.__tasksThemeDelegated !== true) {
    window.__tasksThemeDelegated = true;
    document.addEventListener(
      "click",
      (e) => {
        const trigger = e.target.closest("#modalThemeToggleBtn");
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

    const modalThemeBtn = document.getElementById("modalThemeToggleBtn");
    if (modalThemeBtn) {
      modalThemeBtn.textContent = isDark ? "สลับเป็นธีมสว่าง" : "สลับเป็นธีมมืด";
    }
  });
  bodyObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });

  window.addEventListener("storage", (e) => {
    if (["appTheme", "theme", "appPrimaryColor", "primaryColor"].includes(e.key)) {
      syncAppearanceBetweenNavAndModal();
    }
    if (
      ["inspectorName", "userRole", "isApproved", "isImpersonating", "userPermissions", "assignedRooms", "noAssignedRooms"].includes(
        e.key
      )
    ) {
      ensureImpersonationBanner();
      currentUserName = localStorage.getItem("inspectorName") || currentUserName;
      currentUserRole = localStorage.getItem("userRole") || currentUserRole;
      updateHeaderUI();
      renderRoutineInspectionCard();
      renderTasks();
    }
  });

  window.addEventListener("appProfileUpdated", (e) => {
    const newName = e.detail?.name || localStorage.getItem("inspectorName") || "";
    if (newName) {
      currentUserName = newName;
      if (currentUserProfile) currentUserProfile.name = newName;
    }
    if (Array.isArray(e.detail?.assignedRooms)) {
      if (currentUserProfile) currentUserProfile.assignedRooms = [...e.detail.assignedRooms];
    }
    if (typeof e.detail?.noAssignedRooms === "boolean") {
      if (currentUserProfile) currentUserProfile.noAssignedRooms = e.detail.noAssignedRooms;
    }
    updateHeaderUI();
    renderRoutineInspectionCard();
    renderTasks();
  });
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ============================================================================
// 4. ซิงก์ภาคเรียนปัจจุบันและกลุ่มสิทธิ์จาก settings
// ============================================================================
function applySemesterToUI(semVal) {
  centralCurrentSemester = String(semVal || "1").trim();
  localStorage.setItem("central_current_semester", centralCurrentSemester);

  const semEl = document.getElementById("currentSemesterDisplay");
  if (semEl) semEl.textContent = centralCurrentSemester;

  const badge = document.getElementById("schoolBadgeText");
  if (badge) {
    const schoolSuffix = SCHOOL_INFO?.name
      ? ` • ${SCHOOL_INFO.name}`
      : " • ระบบบริหารจัดการและติดตามผลปฏิบัติงาน";
    badge.textContent = `ภาคเรียนที่ ${centralCurrentSemester}${schoolSuffix}`;
  }
}

async function initGlobalConfigListener() {
  applySemesterToUI(centralCurrentSemester);

  try {
    const globalRef = doc(db, "settings", "global_config");
    const snap = await getDoc(globalRef);
    if (snap.exists()) {
      const data = snap.data();
      const sem = data.term ?? data.currentSemester ?? data.semester;
      if (sem !== undefined && sem !== null && String(sem).trim() !== "") {
        applySemesterToUI(sem);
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

function startListeningPermissionTemplates() {
  if (unsubscribePermConfig) unsubscribePermConfig();
  unsubscribePermConfig = onSnapshot(
    doc(db, "settings", "permission_config"),
    (snap) => {
      permissionTemplatesMap = {};
      if (snap.exists() && Array.isArray(snap.data().templates)) {
        snap.data().templates.forEach((tpl) => {
          if (tpl?.name) {
            permissionTemplatesMap[tpl.name] = {
              name: tpl.name,
              color: tpl.color || "#319795"
            };
          }
        });
      }
      updateHeaderUI();
      renderAssigneeMultiList();
      if (manageLeadersModal && manageLeadersModal.style.display === "flex") {
        renderLeadersManageList();
      }
    },
    (err) => {
      console.warn("Load permission_config warning:", err);
    }
  );
}

// ============================================================================
// 5. Initialization & Auth State
// ============================================================================
function initializeSessionWorkspace(user) {
  currentUser = user || auth.currentUser || null;
  currentUserUid = isImpersonatingMode()
    ? localStorage.getItem("impersonatedUserId") || currentUser?.uid || localStorage.getItem("currentUserId")
    : currentUser?.uid || localStorage.getItem("currentUserId");

  currentUserName = localStorage.getItem("inspectorName") || "ผู้ใช้งาน";
  currentUserRole = localStorage.getItem("userRole") || "inspector";

  startListeningPermissionTemplates();
  startListeningRoomTemplateForRoutine();
  startListeningRoutineInspectionReport(routineInspectionDate);

  if (unsubscribeCurrentUserDoc) unsubscribeCurrentUserDoc();
  if (currentUserUid) {
    unsubscribeCurrentUserDoc = onSnapshot(
      doc(db, "users", currentUserUid),
      (userSnap) => {
        if (userSnap.exists()) {
          currentUserProfile = { docId: userSnap.id, uid: userSnap.id, ...userSnap.data() };
          if (!isImpersonatingMode()) {
            currentUserName = currentUserProfile.name || currentUserName;
            currentUserRole = currentUserProfile.role || currentUserRole;
            localStorage.setItem("inspectorName", currentUserName);
            localStorage.setItem("userRole", currentUserRole);
            localStorage.setItem("userPermissions", JSON.stringify(currentUserProfile.permissions || {}));
            if (Array.isArray(currentUserProfile.assignedRooms)) {
              localStorage.setItem("assignedRooms", JSON.stringify(currentUserProfile.assignedRooms));
            }
            if (typeof currentUserProfile.noAssignedRooms === "boolean") {
              localStorage.setItem("noAssignedRooms", String(currentUserProfile.noAssignedRooms));
            }
          }
        }
        updateHeaderUI();
        renderRoutineInspectionCard();
        if (canCreateTasks() && !unsubscribeUsers) {
          startListeningUsersForMultiSelect();
        }
        renderTasks();
      },
      (err) => {
        console.warn("โหลดโปรไฟล์ผู้ใช้ไม่สำเร็จ:", err);
        updateHeaderUI();
        renderRoutineInspectionCard();
      }
    );
  }

  updateHeaderUI();
  renderRoutineInspectionCard();

  if (canCreateTasks() || isAdminUser()) {
    startListeningUsersForMultiSelect();
  }

  listenToTasks();
}

document.addEventListener("DOMContentLoaded", () => {
  ensureImpersonationBanner();
  initSettingsModalBridge();
  initGlobalConfigListener();
  ensureReportImageUploaderUI();
  bindRoutineInspectionEvents();
  bindEvents();

  if (overdueRefreshTimer) clearInterval(overdueRefreshTimer);
  overdueRefreshTimer = setInterval(() => {
    if (allTasks.length > 0) renderTasks();
  }, 30000);
});

onAuthStateChanged(auth, async (user) => {
  if (!isAuthReadyChecked && typeof auth.authStateReady === "function") {
    isAuthReadyChecked = true;
    try {
      await auth.authStateReady();
      user = auth.currentUser || user;
    } catch (e) {
      console.warn("authStateReady warning:", e);
    }
  }

  if (authGraceTimer) {
    clearTimeout(authGraceTimer);
    authGraceTimer = null;
  }

  const isLoggedIn = localStorage.getItem("isInspectorLoggedIn") === "true";

  if (!user && !isLoggedIn && !isImpersonatingMode()) {
    await showPopupAlert("กรุณาเข้าสู่ระบบก่อนใช้งานระบบติดตามงาน", "ยังไม่ได้เข้าสู่ระบบ", "warning");
    window.location.href = "login.html";
    return;
  }

  if (user || isImpersonatingMode()) {
    initializeSessionWorkspace(user);
    return;
  }

  initializeSessionWorkspace(null);
  authGraceTimer = setTimeout(() => {
    if (!auth.currentUser && !isImpersonatingMode() && localStorage.getItem("isInspectorLoggedIn") !== "true") {
      if (tasksListGrid) {
        tasksListGrid.innerHTML = `
          <div class="empty-state">
            <i class="fa-solid fa-lock" style="color: #f1c40f;"></i>
            <p>เซสชันการยืนยันตัวตนหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง</p>
          </div>`;
      }
    }
  }, 3000);
});

function updateHeaderUI() {
  const nameEl = document.getElementById("currentUserName");
  const roleTagEl = document.getElementById("currentUserRoleTag");
  const userPillEl = document.getElementById("userInfoPill");
  const statusEl = document.getElementById("permissionStatusText");
  const settingsBtn = document.getElementById("settingsBtn");
  const isImp = isImpersonatingMode();

  if (nameEl) nameEl.textContent = currentUserName;

  if (userPillEl) {
    if (isImp) {
      userPillEl.href = "javascript:void(0)";
      userPillEl.onclick = (e) => {
        e.preventDefault();
        showPopupAlert(
          `กำลังดูหน้าจอในฐานะ: ${currentUserName} (โหมดดูอย่างเดียว)`,
          "โหมดดูในฐานะผู้ใช้อื่น",
          "info"
        );
      };
    } else {
      userPillEl.href = "../index.html";
      userPillEl.onclick = null;
    }
  }

  if (settingsBtn) {
    settingsBtn.title = isImp
      ? "โหมดดูอย่างเดียว (ไม่สามารถเปิดตั้งค่าบัญชีของผู้อื่นได้)"
      : "ตั้งค่าระบบ";
  }

  const groupBadgeHtml = currentUserProfile
    ? ` ${getPermissionGroupBadgeHtml(currentUserProfile)}`
    : "";

  if (roleTagEl) {
    if (currentUserRole === "admin") {
      roleTagEl.innerHTML = `<i class="fa-solid fa-crown"></i> ผู้ดูแลระบบ (Admin)`;
      roleTagEl.classList.add("admin");
    } else if (canAssignOrManageTasks()) {
      roleTagEl.innerHTML = `<i class="fa-solid fa-user-shield"></i> หัวหน้างาน / ผู้มอบหมายงาน`;
      roleTagEl.classList.remove("admin");
    } else {
      roleTagEl.innerHTML = `<i class="fa-solid fa-user-check"></i> ผู้รับมอบหมายงาน`;
      roleTagEl.classList.remove("admin");
    }
  }

  if (statusEl) {
    if (isImp) {
      statusEl.innerHTML = `<i class="fa-solid fa-eye" style="color: #c084fc;"></i> กำลังจำลองมุมมองของ <strong>${escapeHtml(currentUserName)}</strong>${groupBadgeHtml} — โหมดดูอย่างเดียว`;
    } else if (isAdminUser()) {
      statusEl.innerHTML = `<i class="fa-solid fa-crown" style="color: #f6e05e;"></i> ผู้ดูแลระบบ (<strong>${escapeHtml(currentUserName)}</strong>)${groupBadgeHtml} — สามารถมอบหมายงาน กำหนดสิทธิ์หัวหน้างาน และติดตามความคืบหน้าทั้งหมดได้`;
    } else if (canAssignOrManageTasks()) {
      statusEl.innerHTML = `<i class="fa-solid fa-user-shield" style="color: #2dd4bf;"></i> ผู้มีสิทธิ์จัดการงาน (<strong>${escapeHtml(currentUserName)}</strong>)${groupBadgeHtml} — สามารถจัดการงานและติดตามความคืบหน้าได้`;
    } else {
      statusEl.innerHTML = `<i class="fa-solid fa-clipboard-check" style="color: #68d391;"></i> ผู้รับมอบหมายงาน (<strong>${escapeHtml(currentUserName)}</strong>)${groupBadgeHtml} — กดยืนยันรับงานที่ได้รับมอบหมาย และบันทึกรายงานความคืบหน้าพร้อมรูปภาพก่อนครบกำหนดส่ง`;
    }
  }

  if (openManageLeadersBtn) {
    openManageLeadersBtn.style.display = isAdminUser() ? "inline-flex" : "none";
  }

  if (openCreateTaskBtn) {
    openCreateTaskBtn.style.display = canCreateTasks() ? "inline-flex" : "none";
  }
}

function startListeningUsersForMultiSelect() {
  if (unsubscribeUsers) unsubscribeUsers();
  unsubscribeUsers = onSnapshot(
    collection(db, "users"),
    (snap) => {
      usersList = [];
      snap.forEach((docSnap) => {
        const u = docSnap.data();
        if (u.isSuspended === true) return;
        if (u.isApproved !== false || u.role === "admin") {
          usersList.push({
            uid: docSnap.id,
            name: (u.name || u.displayName || u.email || "ไม่ระบุชื่อ").trim(),
            role: u.role || "inspector",
            permissionTemplateName: (u.permissionTemplateName || "").trim(),
            permissions: u.permissions && typeof u.permissions === "object" ? u.permissions : {}
          });
        }
      });

      usersList.sort((a, b) => a.name.localeCompare(b.name, "th"));
      renderAssigneeMultiList();
      if (manageLeadersModal && manageLeadersModal.style.display === "flex") {
        renderLeadersManageList();
      }
    },
    (err) => {
      console.error("Load users error:", err);
      if (taskAssigneeMultiList) {
        taskAssigneeMultiList.innerHTML = `<div style="padding: 14px; color: #fc8181; font-size: 0.9rem;">ไม่สามารถโหลดรายชื่อได้</div>`;
      }
    }
  );
}

function renderSelectedAssigneesChips() {
  if (selectedAssigneesCount) {
    selectedAssigneesCount.textContent = `เลือกแล้ว ${selectedAssigneeUids.size} คน`;
  }

  if (!selectedAssigneesChipsBar) return;

  if (selectedAssigneeUids.size === 0) {
    selectedAssigneesChipsBar.innerHTML = `<span class="empty-chip-hint">ยังไม่ได้เลือกผู้รับผิดชอบ (แตะที่รายชื่อด้านล่างเพื่อเลือก)</span>`;
    return;
  }

  const chosen = usersList.filter((u) => selectedAssigneeUids.has(u.uid));
  selectedAssigneesChipsBar.innerHTML = chosen
    .map(
      (u) => `
      <span class="selected-user-chip">
        <span>${escapeHtml(u.name)}</span>
        <button type="button" class="remove-selected-chip-btn" data-uid="${escapeHtml(u.uid)}" title="นำออก">&times;</button>
      </span>
    `
    )
    .join("");

  selectedAssigneesChipsBar.querySelectorAll(".remove-selected-chip-btn").forEach((btn) => {
    btn.onclick = () => {
      selectedAssigneeUids.delete(btn.dataset.uid);
      renderAssigneeMultiList();
    };
  });
}

function renderAssigneeMultiList() {
  renderSelectedAssigneesChips();
  if (!taskAssigneeMultiList) return;

  const kw = (assigneeSearchInput?.value || "").trim().toLowerCase();
  const filteredUsers = usersList.filter(
    (u) =>
      !kw ||
      u.name.toLowerCase().includes(kw) ||
      (u.permissionTemplateName || "").toLowerCase().includes(kw)
  );

  if (filteredUsers.length === 0) {
    taskAssigneeMultiList.innerHTML = `<div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 0.9rem;">ไม่พบรายชื่อที่ค้นหา</div>`;
    return;
  }

  taskAssigneeMultiList.innerHTML = filteredUsers
    .map((u) => {
      const isChecked = selectedAssigneeUids.has(u.uid);
      const isLeader = u.permissions?.canAssignTasks === true;
      const groupBadgeHtml = getPermissionGroupBadgeHtml(u);
      const taskRoleBadge =
        u.role === "admin"
          ? `<span class="assignee-role-mini admin">Admin</span>`
          : isLeader
            ? `<span class="assignee-role-mini leader">หัวหน้างาน</span>`
            : "";

      return `
        <div class="assignee-option-item ${isChecked ? "selected" : ""}" data-uid="${escapeHtml(u.uid)}" role="checkbox" aria-checked="${isChecked}">
          <span class="assignee-check-box">
            <i class="fa-solid fa-check"></i>
          </span>
          <div class="assignee-option-info">
            <div class="assignee-option-top">
              <span class="assignee-option-name">${escapeHtml(u.name)}</span>
              ${taskRoleBadge}
            </div>
            <div class="assignee-option-sub">
              ${groupBadgeHtml}
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  taskAssigneeMultiList.querySelectorAll(".assignee-option-item").forEach((itemEl) => {
    itemEl.onclick = () => {
      const uid = itemEl.dataset.uid;
      if (!uid) return;
      if (selectedAssigneeUids.has(uid)) {
        selectedAssigneeUids.delete(uid);
      } else {
        selectedAssigneeUids.add(uid);
      }
      renderAssigneeMultiList();
    };
  });
}

// ============================================================================
// 6. แอดมินจัดการสิทธิ์ "หัวหน้างาน / ผู้มอบหมายงาน" (พร้อมแสดงกลุ่มสิทธิ์)
// ============================================================================
function openManageLeadersModal() {
  if (blockImpersonationAction("จัดการสิทธิ์หัวหน้างาน")) return;
  if (!isAdminUser()) return;

  if (leaderSearchInput) leaderSearchInput.value = "";
  renderLeadersManageList();
  if (manageLeadersModal) manageLeadersModal.style.display = "flex";
}

function renderLeadersManageList() {
  if (!leadersManageList) return;
  const kw = (leaderSearchInput?.value || "").trim().toLowerCase();

  const filtered = usersList.filter(
    (u) =>
      !kw ||
      u.name.toLowerCase().includes(kw) ||
      (u.permissionTemplateName || "").toLowerCase().includes(kw)
  );

  if (filtered.length === 0) {
    leadersManageList.innerHTML = `<div style="padding: 18px; text-align: center; color: var(--text-muted);">ไม่พบรายชื่อบุคลากร</div>`;
    return;
  }

  leadersManageList.innerHTML = filtered
    .map((u) => {
      const isUserAdmin = u.role === "admin";
      const isLeader = isUserAdmin || u.permissions?.canAssignTasks === true;
      const groupBadgeHtml = getPermissionGroupBadgeHtml(u);

      return `
        <div class="leader-manage-row">
          <div class="leader-user-info">
            <div class="leader-user-name">${escapeHtml(u.name)}</div>
            <div class="leader-user-role-sub" style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 4px;">
              ${
                isUserAdmin
                  ? `<span class="role-pill-mini admin"><i class="fa-solid fa-crown"></i> ผู้ดูแลระบบ (Admin)</span>`
                  : isLeader
                    ? `<span class="role-pill-mini leader"><i class="fa-solid fa-user-shield"></i> หัวหน้างาน / ผู้มอบหมายงาน</span>`
                    : `<span class="role-pill-mini staff"><i class="fa-solid fa-user-check"></i> ผู้รับมอบหมายงาน</span>`
              }
              ${groupBadgeHtml}
            </div>
          </div>

          <div>
            ${
              isUserAdmin
                ? `<span style="font-size: 0.78rem; color: var(--text-muted);">สิทธิ์เต็มระบบ</span>`
                : `
                  <label class="role-switch-wrap" title="เปิด/ปิดสิทธิ์หัวหน้างาน">
                    <input type="checkbox" class="leader-perm-toggle" data-uid="${escapeHtml(u.uid)}" ${isLeader ? "checked" : ""} />
                    <span class="role-switch-slider"></span>
                  </label>
                `
            }
          </div>
        </div>
      `;
    })
    .join("");

  leadersManageList.querySelectorAll(".leader-perm-toggle").forEach((toggleEl) => {
    toggleEl.onchange = async () => {
      const targetUid = toggleEl.dataset.uid;
      const grantLeader = toggleEl.checked;
      toggleEl.disabled = true;

      try {
        await updateDoc(doc(db, "users", targetUid), {
          "permissions.canAssignTasks": grantLeader
        });
      } catch (err) {
        console.error("Update leader permission error:", err);
        toggleEl.checked = !grantLeader;
        await showPopupAlert("ไม่สามารถบันทึกสิทธิ์หัวหน้างานได้: " + err.message, "เกิดข้อผิดพลาด", "danger");
      } finally {
        toggleEl.disabled = false;
      }
    };
  });
}

// ============================================================================
// 7. การคำนวณวันมอบหมาย, เวลากำหนดส่ง, "งานล่าช้า" และ "ส่งงานล่าช้า" (สำหรับงานมอบหมายทั่วไป)
// ============================================================================
function getTaskDueDateObj(task) {
  const raw = (task?.dueDateTime || task?.dueDate || "").trim();
  if (!raw) return null;

  if (raw.includes("T")) {
    const [datePart, timePart] = raw.split("T");
    const [y, m, d] = datePart.split("-").map(Number);
    const [hh, mm] = (timePart || "23:59").split(":").map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d, hh || 0, mm || 0, 59, 999);
  }

  const parts = raw.split("-").map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999);
}

function isTaskSubmittedLate(task) {
  if (!task) return false;
  const progress = typeof task.progress === "number" ? task.progress : 0;
  const isCompleted = task.status === "completed" || progress >= 100;
  if (!isCompleted) return false;

  const dueObj = getTaskDueDateObj(task);
  if (!dueObj) return false;

  if (typeof task.completedAtMs === "number" && task.completedAtMs > 0) {
    return task.completedAtMs > dueObj.getTime();
  }

  const logs = Array.isArray(task.progressLogs) ? task.progressLogs : [];
  for (let i = logs.length - 1; i >= 0; i--) {
    const log = logs[i];
    if (log.status === "completed" || Number(log.progress) >= 100) {
      if (typeof log.timestampMs === "number" && log.timestampMs > 0) {
        return log.timestampMs > dueObj.getTime();
      }
      break;
    }
  }

  if (task.updatedAt && typeof task.updatedAt.toDate === "function") {
    try {
      const updatedDate = task.updatedAt.toDate();
      if (!isNaN(updatedDate.getTime())) {
        return updatedDate.getTime() > dueObj.getTime();
      }
    } catch (_) {}
  }

  return false;
}

function isTaskOverdue(task) {
  if (!task) return false;
  const progress = typeof task.progress === "number" ? task.progress : 0;
  if (task.status === "completed" || progress >= 100) return false;

  const dueObj = getTaskDueDateObj(task);
  if (!dueObj) return false;
  return new Date().getTime() > dueObj.getTime();
}

function getTaskAssignedDateText(task) {
  if (task?.assignedDateText) return task.assignedDateText;

  if (task?.assignedDate) {
    return formatThaiDateTime(task.assignedDate);
  }

  if (task?.createdAt) {
    try {
      const d =
        typeof task.createdAt.toDate === "function"
          ? task.createdAt.toDate()
          : new Date(task.createdAt);
      if (!isNaN(d.getTime())) {
        const day = String(d.getDate()).padStart(2, "0");
        const month = String(d.getMonth() + 1).padStart(2, "0");
        const yearBE = d.getFullYear() + 543;
        const hh = String(d.getHours()).padStart(2, "0");
        const mm = String(d.getMinutes()).padStart(2, "0");
        return `${day}/${month}/${yearBE} เวลา ${hh}:${mm} น.`;
      }
    } catch (_) {}
  }

  return "ไม่ระบุ";
}

function formatThaiDateTime(dateTimeStr) {
  if (!dateTimeStr) return "ไม่ระบุ";
  if (dateTimeStr.includes("T")) {
    const [datePart, timePart] = dateTimeStr.split("T");
    const parts = datePart.split("-");
    if (parts.length !== 3) return dateTimeStr;
    const yearBE = parseInt(parts[0], 10) + 543;
    const shortTime = (timePart || "").slice(0, 5);
    return `${parts[2]}/${parts[1]}/${yearBE}${shortTime ? ` เวลา ${shortTime} น.` : ""}`;
  }

  const parts = dateTimeStr.split("-");
  if (parts.length !== 3) return dateTimeStr;
  const yearBE = parseInt(parts[0], 10) + 543;
  return `${parts[2]}/${parts[1]}/${yearBE} เวลา 23:59 น.`;
}

function getTodayDateTimeInputValue(defaultHour = 16, defaultMinute = 30) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const hh = String(defaultHour).padStart(2, "0");
  const mm = String(defaultMinute).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

// ============================================================================
// 8. Listen & Render Tasks (Real-time + ซิงก์ไปปฏิทิน)
// ============================================================================
function syncTasksCacheForCalendar(tasksArray) {
  try {
    const lightweightList = (Array.isArray(tasksArray) ? tasksArray : []).map((t) => ({
      id: t.id || "",
      title: t.title || "",
      description: t.description || "",
      assigneeUid: t.assigneeUid || "",
      assigneeName: t.assigneeName || "",
      assigneeUids: Array.isArray(t.assigneeUids) ? t.assigneeUids : [],
      assigneeNames: Array.isArray(t.assigneeNames) ? t.assigneeNames : [],
      assignedByUid: t.assignedByUid || "",
      assignedByName: t.assignedByName || "",
      dueDate: t.dueDate || "",
      dueDateTime: t.dueDateTime || "",
      priority: t.priority || "normal",
      status: t.status || "pending",
      progress: typeof t.progress === "number" ? t.progress : 0
    }));
    localStorage.setItem("assigned_tasks_sync", JSON.stringify(lightweightList));
  } catch (err) {
    console.warn("Sync assigned_tasks_sync warning:", err);
  }
}

function listenToTasks() {
  if (unsubscribeTasks) unsubscribeTasks();
  const q = query(collection(db, "assigned_tasks"), orderBy("createdAt", "desc"));
  unsubscribeTasks = onSnapshot(
    q,
    (snapshot) => {
      allTasks = [];
      snapshot.forEach((docSnap) => {
        allTasks.push({ id: docSnap.id, ...docSnap.data() });
      });
      syncTasksCacheForCalendar(allTasks);
      renderTasks();
    },
    (err) => {
      console.error("Listen tasks error:", err);
      tasksListGrid.innerHTML = `
        <div class="empty-state">
          <i class="fa-solid fa-triangle-exclamation" style="color: #fc8181;"></i>
          <p>เกิดข้อผิดพลาดในการโหลดข้อมูลงาน (${escapeHtml(err.message)})</p>
        </div>`;
    }
  );
}

function getVisibleTasks() {
  if (canViewAllTasks()) {
    return allTasks;
  }
  return allTasks.filter((t) => isUserAssignedToTask(t));
}

function renderTasks() {
  const visibleTasks = getVisibleTasks();

  const totalCount = visibleTasks.length;
  const pendingCount = visibleTasks.filter((t) => t.status === "pending").length;
  const inProgressCount = visibleTasks.filter((t) => t.status === "in_progress").length;
  const completedCount = visibleTasks.filter((t) => t.status === "completed").length;

  document.getElementById("statTotalTasks").textContent = totalCount;
  document.getElementById("statPendingTasks").textContent = pendingCount;
  document.getElementById("statInProgressTasks").textContent = inProgressCount;
  document.getElementById("statCompletedTasks").textContent = completedCount;

  const keyword = (taskSearchInput?.value || "").trim().toLowerCase();
  const filtered = visibleTasks.filter((t) => {
    if (activeFilter === "overdue") {
      if (!isTaskOverdue(t) && !isTaskSubmittedLate(t)) return false;
    } else if (activeFilter !== "all" && t.status !== activeFilter) {
      return false;
    }

    if (!keyword) return true;
    const namesJoined = getTaskAssigneeNames(t).join(" ").toLowerCase();
    return (
      (t.title || "").toLowerCase().includes(keyword) ||
      (t.description || "").toLowerCase().includes(keyword) ||
      namesJoined.includes(keyword)
    );
  });

  if (filtered.length === 0) {
    tasksListGrid.innerHTML = `
      <div class="empty-state">
        <i class="fa-regular fa-folder-open"></i>
        <p>${
          canViewAllTasks()
            ? "ไม่พบรายการงานที่ได้รับมอบหมายในหมวดนี้"
            : "ยังไม่มีงานที่ได้รับมอบหมายเพิ่มเติมในหมวดนี้"
        }</p>
      </div>`;
    return;
  }

  const allowEdit = canEditTasks();
  const allowDelete = canDeleteTasks();

  tasksListGrid.innerHTML = filtered
    .map((task) => {
      const overdue = isTaskOverdue(task);
      const submittedLate = isTaskSubmittedLate(task);

      const statusMap = {
        pending: { text: "รอรับงาน", icon: "fa-clock", cls: "badge-pending" },
        in_progress: { text: "กำลังดำเนินการ", icon: "fa-person-digging", cls: "badge-in_progress" },
        completed: { text: "เสร็จสิ้นแล้ว", icon: "fa-circle-check", cls: "badge-completed" }
      };
      const st = statusMap[task.status] || statusMap.pending;

      const lateBadgeHtml = overdue
        ? `<span class="badge badge-overdue"><i class="fa-solid fa-triangle-exclamation"></i> งานล่าช้า</span>`
        : submittedLate
          ? `<span class="badge" style="background: rgba(250, 204, 21, 0.16); color: #facc15; border: 1px solid rgba(250, 204, 21, 0.5);"><i class="fa-solid fa-clock-rotate-left"></i> ส่งงานล่าช้า</span>`
          : "";

      const priorityMap = {
        normal: { text: "ปกติ", cls: "priority-normal" },
        high: { text: "เร่งด่วน", cls: "priority-high" },
        urgent: { text: "ด่วนที่สุด", cls: "priority-urgent" }
      };
      const pr = priorityMap[task.priority] || priorityMap.normal;

      const assigneeNames = getTaskAssigneeNames(task);
      const isMine = isUserAssignedToTask(task);
      const needsAccept = task.status === "pending" && isMine && !isImpersonatingMode();

      const progress = typeof task.progress === "number" ? task.progress : 0;
      const logs = Array.isArray(task.progressLogs) ? task.progressLogs : [];
      const latestLog = logs.length > 0 ? logs[logs.length - 1] : null;
      const latestLogImagesHtml = latestLog
        ? renderReportImagesGalleryHtml(latestLog.images, `${task.title || "รายงาน"} - ${latestLog.updatedBy || ""}`)
        : "";

      const assignedDateDisplay = getTaskAssignedDateText(task);
      const dueDateTimeDisplay = formatThaiDateTime(task.dueDateTime || task.dueDate);

      const editBtnHtml = allowEdit
        ? `<button type="button" class="icon-action-btn edit-task-btn" data-id="${escapeHtml(task.id)}" title="แก้ไขงาน">
             <i class="fa-solid fa-pen"></i>
           </button>`
        : "";

      const deleteBtnHtml = allowDelete
        ? `<button type="button" class="icon-action-btn delete delete-task-btn" data-id="${escapeHtml(task.id)}" title="ลบงาน">
             <i class="fa-solid fa-trash"></i>
           </button>`
        : "";

      const adminControls =
        allowEdit || allowDelete
          ? `<div class="admin-mini-actions">${editBtnHtml}${deleteBtnHtml}</div>`
          : "<div></div>";

      let actionBtnLabel = "ดูรายละเอียด / ประวัติ";
      let actionBtnIcon = "fa-chart-line";
      let actionBtnExtraStyle = "";

      if (needsAccept) {
        actionBtnLabel = "กดรับงาน / ดูรายละเอียด";
        actionBtnIcon = "fa-hand-holding-heart";
        actionBtnExtraStyle = "background: #d97706; box-shadow: 0 4px 14px rgba(217, 119, 6, 0.35);";
      } else if (!isImpersonatingMode() && isMine) {
        actionBtnLabel = "รายงานความคืบหน้า";
        actionBtnIcon = "fa-pen-to-square";
      } else if (canViewAllTasks()) {
        actionBtnLabel = "ติดตามความคืบหน้า";
        actionBtnIcon = "fa-eye";
      }

      const assigneeBadgesHtml =
        assigneeNames.length > 0
          ? assigneeNames
              .map(
                (n) =>
                  `<span class="assignee-chip"><i class="fa-solid fa-user"></i> ${escapeHtml(n)}</span>`
              )
              .join("")
          : `<span>-</span>`;

      const dueColor = overdue ? "#fc8181" : submittedLate ? "#facc15" : "#38bdf8";
      const dueTextColor = overdue ? "#fc8181" : submittedLate ? "#facc15" : "var(--text-heading)";
      const cardExtraStyle = submittedLate && !overdue
        ? `style="border-color: rgba(250, 204, 21, 0.5); box-shadow: 0 6px 20px rgba(250, 204, 21, 0.08);"`
        : "";

      return `
        <article class="task-card ${overdue ? "is-overdue" : ""}" ${cardExtraStyle}>
          <div>
            <div class="task-card-top" style="flex-wrap: wrap;">
              <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                <span class="badge ${st.cls}"><i class="fa-solid ${st.icon}"></i> ${st.text}</span>
                ${lateBadgeHtml}
              </div>
              <span class="priority-tag ${pr.cls}">ความเร่งด่วน: ${pr.text}</span>
            </div>

            <h3 class="task-title" style="margin-top: 12px;">${escapeHtml(task.title)}</h3>
            <p class="task-desc">${escapeHtml(task.description || "ไม่มีรายละเอียดเพิ่มเติม")}</p>
          </div>

          <div class="task-meta">
            <div class="task-meta-row" style="align-items: flex-start;">
              <span style="white-space: nowrap;"><i class="fa-solid fa-users" style="color: var(--primary-color);"></i> ผู้รับผิดชอบ (${assigneeNames.length}):</span>
              <div class="assignee-chips-wrap">${assigneeBadgesHtml}</div>
            </div>
            <div class="task-meta-row">
              <span><i class="fa-regular fa-calendar-plus" style="color: #a78bfa;"></i> วันที่มอบหมาย:</span>
              <strong>${escapeHtml(assignedDateDisplay)}</strong>
            </div>
            <div class="task-meta-row">
              <span><i class="fa-regular fa-clock" style="color: ${dueColor};"></i> กำหนดส่ง:</span>
              <strong style="color: ${dueTextColor};">${escapeHtml(dueDateTimeDisplay)}</strong>
            </div>
            <div class="task-meta-row">
              <span><i class="fa-solid fa-user-tie" style="color: #f1c40f;"></i> ผู้มอบหมาย:</span>
              <strong>${escapeHtml(task.assignedByName || "ผู้ดูแลระบบ")}</strong>
            </div>
          </div>

          <div class="progress-wrap">
            <div class="progress-header">
              <span>ความคืบหน้าปัจจุบัน</span>
              <strong style="color: ${overdue ? "#fc8181" : submittedLate ? "#facc15" : "var(--primary-color)"};">${progress}%</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${overdue ? "overdue-fill" : ""}" style="width: ${progress}%; ${submittedLate ? "background: linear-gradient(90deg, #eab308, #facc15);" : ""}"></div>
            </div>
          </div>

          ${
            latestLog
              ? `
            <div class="latest-note-preview">
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 3px; flex-wrap: wrap;">
                <strong style="color: var(--primary-color);">
                  <i class="fa-solid fa-chart-simple"></i> รายงานล่าสุด (${escapeHtml(latestLog.updatedBy || "-")}): ${Number(latestLog.progress ?? progress)}%
                </strong>
                <span style="font-size: 0.74rem; color: var(--text-muted);">${escapeHtml(latestLog.updatedAtText || "")}</span>
              </div>
              <div>${escapeHtml(latestLog.note)}</div>
              ${latestLogImagesHtml}
            </div>
          `
              : ""
          }

          <div class="task-card-actions">
            ${adminControls}
            <button type="button" class="btn btn-primary open-progress-btn" data-id="${escapeHtml(task.id)}" style="padding: 8px 14px; font-size: 0.84rem; ${actionBtnExtraStyle}">
              <i class="fa-solid ${actionBtnIcon}"></i> ${actionBtnLabel}
            </button>
          </div>
        </article>
      `;
    })
    .join("");

  tasksListGrid.querySelectorAll(".open-progress-btn").forEach((btn) => {
    btn.onclick = () => openProgressDetailModal(btn.dataset.id);
  });

  tasksListGrid.querySelectorAll(".edit-task-btn").forEach((btn) => {
    btn.onclick = () => openEditTaskModal(btn.dataset.id);
  });

  tasksListGrid.querySelectorAll(".delete-task-btn").forEach((btn) => {
    btn.onclick = () => deleteTaskById(btn.dataset.id);
  });

  tasksListGrid.querySelectorAll(".report-attachment-thumb").forEach((imgEl) => {
    imgEl.onclick = () => openReportImageLightbox(imgEl.src, imgEl.dataset.caption || "");
  });
}

// ============================================================================
// 9. Admin/Leader Create / Edit / Delete Task
// ============================================================================
function openCreateTaskModal() {
  if (blockImpersonationAction("มอบหมายงาน")) return;
  if (!canCreateTasks()) return;

  if (!unsubscribeUsers) {
    startListeningUsersForMultiSelect();
  }

  document.getElementById("editTaskId").value = "";
  document.getElementById("taskFormModalTitle").innerHTML = `
    <i class="fa-solid fa-file-circle-plus" style="color: var(--primary-color);"></i>
    <span>มอบหมายงานใหม่</span>`;
  document.getElementById("saveTaskSubmitBtn").innerHTML = `<i class="fa-solid fa-paper-plane"></i> บันทึกและมอบหมายงาน`;
  taskForm.reset();

  selectedAssigneeUids.clear();
  if (assigneeSearchInput) assigneeSearchInput.value = "";
  renderAssigneeMultiList();

  document.getElementById("taskDueDateTimeInput").value = getTodayDateTimeInputValue(16, 30);

  taskFormModal.style.display = "flex";
}

function openEditTaskModal(taskId) {
  if (blockImpersonationAction("แก้ไขงาน")) return;
  if (!canEditTasks()) return;

  if (!unsubscribeUsers) {
    startListeningUsersForMultiSelect();
  }

  const task = allTasks.find((t) => t.id === taskId);
  if (!task) return;

  document.getElementById("editTaskId").value = task.id;
  document.getElementById("taskFormModalTitle").innerHTML = `
    <i class="fa-solid fa-pen-to-square" style="color: var(--primary-color);"></i>
    <span>แก้ไขรายละเอียดงาน</span>`;
  document.getElementById("saveTaskSubmitBtn").innerHTML = `<i class="fa-solid fa-floppy-disk"></i> บันทึกการแก้ไข`;

  document.getElementById("taskTitleInput").value = task.title || "";
  document.getElementById("taskDescInput").value = task.description || "";

  let rawDue = task.dueDateTime || task.dueDate || "";
  if (rawDue && !rawDue.includes("T")) {
    rawDue = `${rawDue}T23:59`;
  }
  document.getElementById("taskDueDateTimeInput").value = rawDue;
  document.getElementById("taskPrioritySelect").value = task.priority || "normal";

  selectedAssigneeUids = new Set(getTaskAssigneeUids(task));
  if (assigneeSearchInput) assigneeSearchInput.value = "";
  renderAssigneeMultiList();

  taskFormModal.style.display = "flex";
}

async function handleTaskFormSubmit(e) {
  e.preventDefault();
  if (blockImpersonationAction("บันทึกงาน")) return;

  const editId = document.getElementById("editTaskId").value;
  if (editId && !canEditTasks()) return;
  if (!editId && !canCreateTasks()) return;

  if (selectedAssigneeUids.size === 0) {
    await showPopupAlert("กรุณาเลือกผู้ได้รับมอบหมายงานอย่างน้อย 1 คน", "ข้อมูลไม่ครบถ้วน", "warning");
    return;
  }

  const title = document.getElementById("taskTitleInput").value.trim();
  const description = document.getElementById("taskDescInput").value.trim();
  const dueDateTime = document.getElementById("taskDueDateTimeInput").value;
  const dueDate = dueDateTime ? dueDateTime.split("T")[0] : "";
  const priority = document.getElementById("taskPrioritySelect").value;

  const chosenUsers = usersList.filter((u) => selectedAssigneeUids.has(u.uid));
  const assigneeUids = chosenUsers.map((u) => u.uid);
  const assigneeNames = chosenUsers.map((u) => u.name);

  const primaryUid = assigneeUids[0] || "";
  const joinedNames = assigneeNames.join(", ");

  const submitBtn = document.getElementById("saveTaskSubmitBtn");
  submitBtn.disabled = true;

  try {
    if (editId) {
      await updateDoc(doc(db, "assigned_tasks", editId), {
        title,
        description,
        assigneeUid: primaryUid,
        assigneeName: joinedNames,
        assigneeUids,
        assigneeNames,
        dueDate,
        dueDateTime,
        priority,
        updatedAt: serverTimestamp()
      });
      taskFormModal.style.display = "none";
      await showPopupAlert("แก้ไขรายละเอียดงานเรียบร้อยแล้ว", "บันทึกสำเร็จ", "success");
    } else {
      const now = new Date();
      const assignedDateText = `${String(now.getDate()).padStart(2, "0")}/${String(
        now.getMonth() + 1
      ).padStart(2, "0")}/${now.getFullYear() + 543} เวลา ${String(now.getHours()).padStart(
        2,
        "0"
      )}:${String(now.getMinutes()).padStart(2, "0")} น.`;

      await addDoc(collection(db, "assigned_tasks"), {
        title,
        description,
        assigneeUid: primaryUid,
        assigneeName: joinedNames,
        assigneeUids,
        assigneeNames,
        assignedByUid: currentUserUid || "",
        assignedByName: currentUserName,
        assignedDateText,
        dueDate,
        dueDateTime,
        priority,
        status: "pending",
        progress: 0,
        acceptedBy: [],
        progressLogs: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      taskFormModal.style.display = "none";
      await showPopupAlert(
        `มอบหมายงานให้ "${joinedNames}" เรียบร้อยแล้ว`,
        "มอบหมายงานสำเร็จ",
        "success"
      );
    }
  } catch (err) {
    console.error("Save task error:", err);
    await showPopupAlert("เกิดข้อผิดพลาดในการบันทึกข้อมูลงาน: " + err.message, "บันทึกไม่สำเร็จ", "danger");
  } finally {
    submitBtn.disabled = false;
  }
}

async function deleteTaskById(taskId) {
  if (blockImpersonationAction("ลบงาน")) return;
  if (!canDeleteTasks()) return;

  const task = allTasks.find((t) => t.id === taskId);
  const taskLabel = task?.title ? `"${task.title}"` : "รายการงานนี้";

  const isConfirmed = await showPopupConfirm(
    `คุณต้องการลบ ${taskLabel} ใช่หรือไม่?\nเมื่อลบแล้วจะไม่สามารถกู้คืนข้อมูลได้`,
    "ยืนยันการลบรายการงาน",
    "ลบรายการ",
    true
  );
  if (!isConfirmed) return;

  try {
    await deleteDoc(doc(db, "assigned_tasks", taskId));
    await showPopupAlert("ลบรายการงานเรียบร้อยแล้ว", "ลบสำเร็จ", "success");
  } catch (err) {
    console.error("Delete task error:", err);
    await showPopupAlert("เกิดข้อผิดพลาดในการลบรายการงาน: " + err.message, "ลบไม่สำเร็จ", "danger");
  }
}

// ============================================================================
// 10. Accept Task, Progress Tracking & Reporting Modal
// ============================================================================
function syncProgressPercentInputs(val) {
  const clamped = Math.max(0, Math.min(100, parseInt(val, 10) || 0));
  if (progressPercentRange) {
    progressPercentRange.removeAttribute("min");
    progressPercentRange.value = clamped;
  }
  if (progressPercentNumber) {
    progressPercentNumber.removeAttribute("min");
    progressPercentNumber.value = clamped;
  }
  if (progressPercentLabel) progressPercentLabel.textContent = `${clamped}%`;

  if (progressStatusSelect) {
    if (clamped === 100) {
      progressStatusSelect.value = "completed";
    } else {
      progressStatusSelect.value = "in_progress";
    }
  }
}

function openProgressDetailModal(taskId) {
  const task = allTasks.find((t) => t.id === taskId);
  if (!task) return;

  ensureReportImageUploaderUI();
  resetPendingReportImages();

  document.getElementById("progressTaskId").value = task.id;

  const assigneeNames = getTaskAssigneeNames(task);
  const overdue = isTaskOverdue(task);
  const submittedLate = isTaskSubmittedLate(task);
  const statusLabelMap = {
    pending: "รอรับงาน",
    in_progress: "กำลังดำเนินการ",
    completed: "เสร็จสิ้นแล้ว"
  };

  let statusSuffix = "";
  let statusColor = "inherit";
  if (overdue) {
    statusSuffix = " (⚠️ งานล่าช้า - เลยกำหนดส่ง)";
    statusColor = "#fc8181";
  } else if (submittedLate) {
    statusSuffix = " (⏰ ส่งงานล่าช้า - เสร็จหลังกำหนดส่ง)";
    statusColor = "#facc15";
  }

  const statusText = `${statusLabelMap[task.status] || "รอรับงาน"}${statusSuffix}`;

  const headerBox = document.getElementById("progressTaskHeaderBox");
  headerBox.innerHTML = `
    <h3 style="font-size: 1.05rem; color: var(--text-heading); margin-bottom: 6px;">${escapeHtml(task.title)}</h3>
    <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 10px; line-height: 1.5;">${escapeHtml(task.description || "ไม่มีรายละเอียดเพิ่มเติม")}</p>
    <div style="display: flex; flex-wrap: wrap; gap: 14px; font-size: 0.82rem; color: var(--text-main);">
      <span><i class="fa-solid fa-users" style="color: var(--primary-color);"></i> ผู้รับผิดชอบ: <strong>${escapeHtml(assigneeNames.join(", ") || "-")}</strong></span>
      <span><i class="fa-regular fa-calendar-plus" style="color: #a78bfa;"></i> วันที่มอบหมาย: <strong>${escapeHtml(getTaskAssignedDateText(task))}</strong></span>
      <span><i class="fa-regular fa-clock" style="color: ${overdue ? "#fc8181" : submittedLate ? "#facc15" : "#38bdf8"};"></i> กำหนดส่ง: <strong style="color: ${overdue ? "#fc8181" : submittedLate ? "#facc15" : "inherit"};">${escapeHtml(formatThaiDateTime(task.dueDateTime || task.dueDate))}</strong></span>
      <span><i class="fa-solid fa-flag" style="color: ${overdue ? "#fc8181" : submittedLate ? "#facc15" : "#f59e0b"};"></i> สถานะ: <strong style="color: ${statusColor};">${escapeHtml(statusText)}</strong></span>
      <span><i class="fa-solid fa-chart-pie" style="color: #f1c40f;"></i> ความคืบหน้า: <strong style="color: ${submittedLate ? "#facc15" : "var(--primary-color)"};">${task.progress || 0}%</strong></span>
    </div>
  `;

  const currentPct = typeof task.progress === "number" ? task.progress : 0;
  syncProgressPercentInputs(currentPct);
  progressStatusSelect.value = task.status === "completed" ? "completed" : "in_progress";
  document.getElementById("progressNoteInput").value = "";

  const isMine = isUserAssignedToTask(task);
  const isImp = isImpersonatingMode();

  const acceptSection = document.getElementById("acceptTaskSection");
  const updateSection = document.getElementById("progressUpdateSection");
  const assignerNote = document.getElementById("assignerReadonlyNote");

  if (acceptSection) acceptSection.style.display = "none";
  if (updateSection) updateSection.style.display = "none";
  if (assignerNote) assignerNote.style.display = "none";

  if (!isImp && isMine) {
    if (task.status === "pending") {
      if (acceptSection) acceptSection.style.display = "block";
    } else {
      if (updateSection) updateSection.style.display = "block";
    }
  } else if (canViewAllTasks() && !isMine) {
    if (assignerNote) assignerNote.style.display = "flex";
  }

  const rawLogs = Array.isArray(task.progressLogs) ? task.progressLogs : [];
  const logsWithMeta = rawLogs.map((log, originalIdx) => ({
    ...log,
    originalIndex: originalIdx,
    prevProgress: originalIdx > 0 ? Number(rawLogs[originalIdx - 1].progress ?? 0) : 0
  }));
  const logs = [...logsWithMeta].reverse();

  const timelineList = document.getElementById("progressTimelineList");
  const canDeleteLog = !isImp && (isMine || canEditTasks() || isAdminUser());

  if (logs.length === 0) {
    timelineList.innerHTML = `<p style="font-size: 0.85rem; color: var(--text-muted); text-align: center; padding: 14px;">ยังไม่มีประวัติการรับงานหรือรายงานความคืบหน้า</p>`;
  } else {
    timelineList.innerHTML = logs
      .map((log) => {
        const pct = Number(log.progress ?? 0);
        const prevPct = Number(log.prevProgress ?? 0);
        const pctChangeText =
          prevPct !== pct ? `ความคืบหน้า: ${prevPct}% → ${pct}%` : `รายงานเพิ่มเติม (${pct}%)`;
        const isAcceptEvent = log.type === "accept";
        const imagesHtml = renderReportImagesGalleryHtml(
          log.images,
          `${log.updatedBy || ""} (${log.updatedAtText || ""})`
        );

        const deleteLogBtnHtml = canDeleteLog
          ? `<button type="button" class="delete-single-log-btn" data-orig-idx="${log.originalIndex}" title="ลบเฉพาะรายการนี้" style="
              background: rgba(239, 68, 68, 0.14);
              color: #f87171;
              border: 1px solid rgba(239, 68, 68, 0.35);
              border-radius: 6px;
              padding: 2px 8px;
              font-size: 0.74rem;
              cursor: pointer;
              display: inline-flex;
              align-items: center;
              gap: 4px;
            ">
              <i class="fa-solid fa-trash-can"></i> ลบ
            </button>`
          : "";

        return `
          <div class="timeline-item" style="${isAcceptEvent ? "border-left-color: #f59e0b;" : ""}">
            <div class="timeline-top" style="flex-wrap: wrap; gap: 6px; justify-content: space-between;">
              <span style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                <i class="fa-solid ${isAcceptEvent ? "fa-hand-holding-heart" : "fa-user"}"></i>
                <strong>${escapeHtml(log.updatedBy || "-")}</strong>
                ${
                  isAcceptEvent
                    ? `<span style="background: rgba(245, 158, 11, 0.16); color: #f59e0b; border: 1px solid rgba(245, 158, 11, 0.38); padding: 1px 9px; border-radius: 999px; font-size: 0.74rem; font-weight: 600;">ยืนยันรับงาน</span>`
                    : `<span style="background: rgba(49, 151, 149, 0.16); color: var(--primary-color); border: 1px solid rgba(49, 151, 149, 0.35); padding: 1px 9px; border-radius: 999px; font-size: 0.74rem; font-weight: 600;">${pctChangeText}</span>`
                }
              </span>
              <span style="display: inline-flex; align-items: center; gap: 8px;">
                <span>${escapeHtml(log.updatedAtText || "")}</span>
                ${deleteLogBtnHtml}
              </span>
            </div>
            <div class="timeline-note" style="margin-top: 4px;">${escapeHtml(log.note)}</div>
            ${imagesHtml}
          </div>
        `;
      })
      .join("");

    timelineList.querySelectorAll(".report-attachment-thumb").forEach((imgEl) => {
      imgEl.onclick = () => openReportImageLightbox(imgEl.src, imgEl.dataset.caption || "");
    });

    timelineList.querySelectorAll(".delete-single-log-btn").forEach((btn) => {
      btn.onclick = () => {
        const origIdx = Number(btn.dataset.origIdx);
        deleteProgressLogItem(task.id, origIdx);
      };
    });
  }

  progressModal.style.display = "flex";
}

async function handleAcceptTask() {
  if (blockImpersonationAction("กดรับงาน")) return;

  const taskId = document.getElementById("progressTaskId").value;
  const task = allTasks.find((t) => t.id === taskId);
  if (!task || !isUserAssignedToTask(task)) return;

  const now = new Date();
  const updatedAtText = `${now.toLocaleDateString("th-TH")} ${now.toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit"
  })} น.`;

  if (confirmAcceptTaskBtn) confirmAcceptTaskBtn.disabled = true;

  try {
    const existingLogs = Array.isArray(task.progressLogs) ? [...task.progressLogs] : [];
    existingLogs.push({
      logId: "log_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      type: "accept",
      status: "in_progress",
      progress: typeof task.progress === "number" ? task.progress : 0,
      note: `ยืนยันรับมอบหมายงานและเริ่มดำเนินการ`,
      updatedBy: currentUserName,
      updatedAtText,
      timestampMs: now.getTime()
    });

    await updateDoc(doc(db, "assigned_tasks", taskId), {
      status: "in_progress",
      acceptedAt: serverTimestamp(),
      acceptedBy: arrayUnion({
        uid: currentUserUid || "",
        name: currentUserName,
        acceptedAtText: updatedAtText
      }),
      updatedAt: serverTimestamp(),
      progressLogs: existingLogs
    });

    task.status = "in_progress";
    task.progressLogs = existingLogs;
    openProgressDetailModal(taskId);
    await showPopupAlert("ยืนยันรับมอบหมายงานเรียบร้อยแล้ว สามารถรายงานความคืบหน้าได้ทันที", "ยืนยันรับงานสำเร็จ", "success");
  } catch (err) {
    console.error("Accept task error:", err);
    await showPopupAlert("เกิดข้อผิดพลาดในการยืนยันรับงาน: " + err.message, "เกิดข้อผิดพลาด", "danger");
  } finally {
    if (confirmAcceptTaskBtn) confirmAcceptTaskBtn.disabled = false;
  }
}

async function handleProgressReportSubmit(e) {
  e.preventDefault();
  if (blockImpersonationAction("ส่งรายงานความคืบหน้า")) return;

  const taskId = document.getElementById("progressTaskId").value;
  const task = allTasks.find((t) => t.id === taskId);
  if (!task || !isUserAssignedToTask(task)) {
    await showPopupAlert(
      "เฉพาะผู้ได้รับมอบหมายงานเท่านั้นที่สามารถส่งรายงานความคืบหน้าได้",
      "ไม่มีสิทธิ์ส่งรายงาน",
      "warning"
    );
    return;
  }

  let newStatus = progressStatusSelect.value;
  let newProgress = parseInt(progressPercentRange.value, 10);
  if (isNaN(newProgress)) {
    newProgress = typeof task.progress === "number" ? task.progress : 0;
  }

  const note = document.getElementById("progressNoteInput").value.trim();
  const attachedImagesData = pendingReportImages.map((item) => item.dataUrl);

  if (!note && attachedImagesData.length === 0) {
    await showPopupAlert(
      "กรุณากรอกรายละเอียดรายงาน หรือแนบรูปภาพอย่างน้อย 1 รูป",
      "ข้อมูลไม่ครบถ้วน",
      "warning"
    );
    return;
  }

  if (newStatus === "completed") {
    newProgress = 100;
  } else if (newProgress === 100 && newStatus !== "completed") {
    newStatus = "completed";
  }

  const now = new Date();
  const nowMs = now.getTime();
  const updatedAtText = `${now.toLocaleDateString("th-TH")} ${now.toLocaleTimeString("th-TH", {
    hour: "2-digit",
    minute: "2-digit"
  })} น.`;

  const submitBtn = document.getElementById("submitProgressBtn");
  submitBtn.disabled = true;

  try {
    const existingLogs = Array.isArray(task.progressLogs) ? [...task.progressLogs] : [];
    const logEntry = {
      logId: "log_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      type: "report",
      status: newStatus,
      progress: newProgress,
      note: note || "อัปเดตรายงานเพิ่มเติม",
      updatedBy: currentUserName,
      updatedAtText,
      timestampMs: nowMs
    };
    if (attachedImagesData.length > 0) {
      logEntry.images = attachedImagesData;
    }

    existingLogs.push(logEntry);

    const isCompletedNow = newStatus === "completed" || newProgress >= 100;
    const completedAtMsVal = isCompletedNow
      ? (typeof task.completedAtMs === "number" && task.status === "completed" ? task.completedAtMs : nowMs)
      : null;

    await updateDoc(doc(db, "assigned_tasks", taskId), {
      status: newStatus,
      progress: newProgress,
      completedAtMs: completedAtMsVal,
      updatedAt: serverTimestamp(),
      progressLogs: existingLogs
    });

    const dueObj = getTaskDueDateObj(task);
    const isLateCompletion = isCompletedNow && dueObj && completedAtMsVal > dueObj.getTime();

    resetPendingReportImages();
    progressModal.style.display = "none";
    await showPopupAlert(
      `บันทึกรายงานความคืบหน้า (${newProgress}%)${isLateCompletion ? " [ส่งงานล่าช้า]" : ""}${attachedImagesData.length > 0 ? ` พร้อมรูปภาพ ${attachedImagesData.length} รูป` : ""} เรียบร้อยแล้ว`,
      "ส่งรายงานสำเร็จ",
      "success"
    );
  } catch (err) {
    console.error("Report progress error:", err);
    await showPopupAlert("เกิดข้อผิดพลาดในการส่งรายงานความคืบหน้า: " + err.message, "ส่งรายงานไม่สำเร็จ", "danger");
  } finally {
    submitBtn.disabled = false;
  }
}

async function deleteProgressLogItem(taskId, originalIndex) {
  if (blockImpersonationAction("ลบประวัติความคืบหน้า")) return;

  const task = allTasks.find((t) => t.id === taskId);
  if (!task) return;

  const canManageLog = isUserAssignedToTask(task) || canEditTasks() || isAdminUser();
  if (!canManageLog) {
    await showPopupAlert("คุณไม่มีสิทธิ์ลบประวัติความคืบหน้านี้", "ไม่มีสิทธิ์ดำเนินการ", "warning");
    return;
  }

  const rawLogs = Array.isArray(task.progressLogs) ? [...task.progressLogs] : [];
  if (originalIndex < 0 || originalIndex >= rawLogs.length) return;

  const targetLog = rawLogs[originalIndex];
  const isConfirmed = await showPopupConfirm(
    `ต้องการลบรายการรายงาน "${targetLog.note || "รายการนี้"}" (${targetLog.progress ?? 0}%) ใช่หรือไม่?\n(รายการรายงานอื่นๆ ที่อยู่ก่อนหน้าและหลังจากนี้จะยังคงอยู่ตามปกติ)`,
    "ยืนยันการลบประวัติความคืบหน้า",
    "ลบรายการนี้",
    true
  );
  if (!isConfirmed) return;

  rawLogs.splice(originalIndex, 1);

  let latestProgress = 0;
  let latestStatus = "pending";
  let latestCompletedAtMs = null;

  if (rawLogs.length > 0) {
    const lastRemainingLog = rawLogs[rawLogs.length - 1];
    latestProgress = typeof lastRemainingLog.progress === "number" ? lastRemainingLog.progress : 0;
    if (latestProgress >= 100 || lastRemainingLog.status === "completed") {
      latestProgress = 100;
      latestStatus = "completed";
      latestCompletedAtMs =
        typeof lastRemainingLog.timestampMs === "number"
          ? lastRemainingLog.timestampMs
          : (task.completedAtMs || null);
    } else {
      latestStatus = "in_progress";
      latestCompletedAtMs = null;
    }
  }

  try {
    await updateDoc(doc(db, "assigned_tasks", taskId), {
      progressLogs: rawLogs,
      progress: latestProgress,
      status: latestStatus,
      completedAtMs: latestCompletedAtMs,
      updatedAt: serverTimestamp()
    });

    task.progressLogs = rawLogs;
    task.progress = latestProgress;
    task.status = latestStatus;
    task.completedAtMs = latestCompletedAtMs;
    openProgressDetailModal(taskId);

    await showPopupAlert("ลบรายการความคืบหน้าที่เลือกเรียบร้อยแล้ว", "ลบสำเร็จ", "success");
  } catch (err) {
    console.error("Delete progress log error:", err);
    await showPopupAlert("เกิดข้อผิดพลาดในการลบประวัติ: " + err.message, "ลบไม่สำเร็จ", "danger");
  }
}

// ============================================================================
// 11. Events
// ============================================================================
function bindEvents() {
  if (openCreateTaskBtn) openCreateTaskBtn.onclick = openCreateTaskModal;
  if (closeTaskFormModal) closeTaskFormModal.onclick = () => (taskFormModal.style.display = "none");
  if (cancelTaskFormBtn) cancelTaskFormBtn.onclick = () => (taskFormModal.style.display = "none");
  if (taskForm) taskForm.onsubmit = handleTaskFormSubmit;

  if (assigneeSearchInput) {
    assigneeSearchInput.addEventListener("input", renderAssigneeMultiList);
  }

  if (selectAllAssigneesBtn) {
    selectAllAssigneesBtn.onclick = () => {
      const kw = (assigneeSearchInput?.value || "").trim().toLowerCase();
      usersList
        .filter(
          (u) =>
            !kw ||
            u.name.toLowerCase().includes(kw) ||
            (u.permissionTemplateName || "").toLowerCase().includes(kw)
        )
        .forEach((u) => selectedAssigneeUids.add(u.uid));
      renderAssigneeMultiList();
    };
  }

  if (clearAllAssigneesBtn) {
    clearAllAssigneesBtn.onclick = () => {
      selectedAssigneeUids.clear();
      renderAssigneeMultiList();
    };
  }

  if (openManageLeadersBtn) openManageLeadersBtn.onclick = openManageLeadersModal;
  if (closeManageLeadersModal) closeManageLeadersModal.onclick = () => (manageLeadersModal.style.display = "none");
  if (doneManageLeadersBtn) doneManageLeadersBtn.onclick = () => (manageLeadersModal.style.display = "none");
  if (leaderSearchInput) {
    leaderSearchInput.addEventListener("input", renderLeadersManageList);
  }

  if (closeProgressModal) closeProgressModal.onclick = () => (progressModal.style.display = "none");
  if (confirmAcceptTaskBtn) confirmAcceptTaskBtn.onclick = handleAcceptTask;
  if (progressReportForm) progressReportForm.onsubmit = handleProgressReportSubmit;

  if (progressPercentRange) {
    progressPercentRange.oninput = () => {
      syncProgressPercentInputs(progressPercentRange.value);
    };
  }

  if (progressPercentNumber) {
    progressPercentNumber.oninput = () => {
      syncProgressPercentInputs(progressPercentNumber.value);
    };
  }

  if (progressStatusSelect) {
    progressStatusSelect.onchange = () => {
      if (progressStatusSelect.value === "completed") {
        syncProgressPercentInputs(100);
      }
    };
  }

  if (statusFilterTabs) {
    statusFilterTabs.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.onclick = () => {
        statusFilterTabs.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        activeFilter = btn.dataset.filter;
        renderTasks();
      };
    });
  }

  if (taskSearchInput) {
    taskSearchInput.addEventListener("input", renderTasks);
  }

  window.addEventListener("click", (e) => {
    if (e.target === taskFormModal) taskFormModal.style.display = "none";
    if (e.target === progressModal) progressModal.style.display = "none";
    if (e.target === manageLeadersModal) manageLeadersModal.style.display = "none";
  });
}