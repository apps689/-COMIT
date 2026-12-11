// ============================================================================
// js/perm-guard.js
// ระบบควบคุมสิทธิ์อัตโนมัติ + โหมดเข้าดูในฐานะผู้ใช้อื่นแบบอ่านอย่างเดียว (View-Only)
// ============================================================================

import { db, auth, SCHOOL_INFO } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { doc, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

function safeParseJSON(raw, fallback) {
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function isImpersonatingMode() {
  return localStorage.getItem("isImpersonating") === "true";
}

let currentRole = localStorage.getItem("userRole") || "guest";
let currentPerms = safeParseJSON(localStorage.getItem("userPermissions"), {});
let currentServices = safeParseJSON(localStorage.getItem("allowedServices"), []);
let unsubscribeUserDoc = null;
let rafScheduled = false;

function injectGuardStyles() {
  if (document.getElementById("perm-guard-styles")) return;
  const style = document.createElement("style");
  style.id = "perm-guard-styles";
  style.textContent = `
    [data-perm-hidden="true"] {
      display: none !important;
    }
    [data-perm-disabled="true"] {
      opacity: 0.45 !important;
      cursor: not-allowed !important;
      filter: grayscale(40%);
    }
    #adminImpersonateBanner {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      width: 100%;
      z-index: 99999;
      background: linear-gradient(90deg, #d97706 0%, #b45309 100%);
      color: #ffffff;
      padding: 8px 16px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      flex-wrap: wrap;
      font-family: 'Kanit', sans-serif;
      font-size: 0.85rem;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
    }
    #exitImpersonateBtn {
      background: #ffffff;
      color: #92400e;
      border: none;
      border-radius: 999px;
      padding: 4px 14px;
      font-family: 'Kanit', sans-serif;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2);
    }
    #exitImpersonateBtn:hover {
      background: #fef3c7;
    }
  `;
  document.head.appendChild(style);
}

// ออกจากโหมดเข้าดูในฐานะผู้ใช้อื่น และกู้คืนสิทธิ์ Admin
export function exitImpersonation() {
  const backup = safeParseJSON(localStorage.getItem("adminBackupSession"), null);
  if (backup) {
    localStorage.setItem("userRole", backup.userRole || "admin");
    localStorage.setItem("inspectorName", backup.inspectorName || "ผู้ดูแลระบบ");
    localStorage.setItem("assignedRooms", backup.assignedRooms || "[]");
    localStorage.setItem("userPermissions", backup.userPermissions || "{}");
    localStorage.setItem("allowedServices", backup.allowedServices || "[]");
  } else {
    localStorage.setItem("userRole", "admin");
  }

  localStorage.removeItem("isImpersonating");
  localStorage.removeItem("impersonatedUserId");
  localStorage.removeItem("impersonatedUserEmail");
  localStorage.removeItem("adminBackupSession");

  const isInPages = window.location.pathname.includes("/pages/");
  window.location.href = isInPages ? "admin.html" : "pages/admin.html";
}

function renderImpersonateBannerIfNeeded() {
  if (!document.body) return;
  const existing = document.getElementById("adminImpersonateBanner");

  if (!isImpersonatingMode()) {
    if (existing) existing.remove();
    return;
  }

  const targetName = localStorage.getItem("inspectorName") || "ผู้ใช้งาน";
  const targetRole = localStorage.getItem("userRole") || "inspector";
  const roleLabel = targetRole === "admin" ? "Admin" : "ผู้ใช้งานทั่วไป";

  if (!existing) {
    const banner = document.createElement("div");
    banner.id = "adminImpersonateBanner";
    banner.innerHTML = `
      <span>
        <i class="fa-solid fa-eye"></i>
        กำลังเข้าดูในฐานะ: <strong>${targetName}</strong> (${roleLabel}) • <u>โหมดดูอย่างเดียว (ห้ามเพิ่ม/ลบ/บันทึกข้อมูล)</u>
      </span>
      <button type="button" id="exitImpersonateBtn">
        <i class="fa-solid fa-right-from-bracket"></i> กลับหน้า Admin
      </button>
    `;
    document.body.prepend(banner);
    document.getElementById("exitImpersonateBtn").onclick = exitImpersonation;

    const h = banner.offsetHeight || 42;
    const currentPad = parseInt(getComputedStyle(document.body).paddingTop, 10) || 0;
    if (currentPad < h) {
      document.body.style.paddingTop = `${h}px`;
    }
    const stickyHeader = document.querySelector(".app-header");
    if (stickyHeader) {
      stickyHeader.style.top = `${h}px`;
    }
  }
}

// ดักบล็อกการเพิ่ม ลบ หรือบันทึกข้อมูลในทุกหน้าเมื่ออยู่ในโหมดดูแทนผู้ใช้อื่น
function initReadOnlyShieldForImpersonation() {
  if (window.__permReadOnlyShieldInstalled) return;
  window.__permReadOnlyShieldInstalled = true;

  // 1. บล็อกการส่งฟอร์ม (Submit)
  document.addEventListener(
    "submit",
    (e) => {
      if (!isImpersonatingMode()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      alert("🔒 โหมดเข้าดูในฐานะผู้ใช้อื่น (ดูได้อย่างเดียว)\nไม่สามารถบันทึกหรือส่งข้อมูลในนามบัญชีอื่นได้ครับ");
    },
    true
  );

  // 2. บล็อกปุ่มกดที่มีลักษณะเป็นการเพิ่ม / ลบ / บันทึก / อนุมัติ (แต่ยังกดดูข้อมูล สลับแท็บ หรือเปิดหน้าต่างดูได้)
  const writeKeywords = [
    "บันทึก", "ส่งรายงาน", "ลบ", "อนุมัติ", "ยืนยันการ",
    "อัปโหลด", "เพิ่มรายการ", "เพิ่มข้อมูล", "เบิกครุภัณฑ์", "แก้ไขข้อมูล"
  ];
  const safeKeywords = [
    "กลับหน้า admin", "ปิด", "ยกเลิก", "ดู", "ค้นหา", "กรอง", "พิมพ์", "ตั้งค่า"
  ];

  document.addEventListener(
    "click",
    (e) => {
      if (!isImpersonatingMode()) return;

      const btn = e.target.closest("button, input[type='submit'], [data-write-action='true']");
      if (!btn || btn.id === "exitImpersonateBtn") return;

      const label = (btn.innerText || btn.value || btn.getAttribute("title") || "").trim().toLowerCase();
      if (!label) return;

      const isSafe = safeKeywords.some((k) => label.includes(k));
      if (isSafe && !btn.hasAttribute("data-write-action")) return;

      const isWrite =
        btn.type === "submit" ||
        btn.hasAttribute("data-write-action") ||
        writeKeywords.some((k) => label.includes(k));

      if (isWrite) {
        e.preventDefault();
        e.stopImmediatePropagation();
        alert("🔒 โหมดเข้าดูในฐานะผู้ใช้อื่น (ดูได้อย่างเดียว)\nไม่สามารถเพิ่ม แก้ไข หรือลบข้อมูลในนามบัญชีผู้ใช้นี้ได้ครับ");
      }
    },
    true
  );
}

export function hasPerm(permExpression, strictAdmin = false) {
  if (!permExpression || !permExpression.trim()) return true;
  if (!strictAdmin && currentRole === "admin") return true;

  const expr = permExpression.trim();
  if (expr.includes("|")) {
    return expr.split("|").some((k) => Boolean(currentPerms[k.trim()]));
  }
  if (expr.includes(",")) {
    return expr.split(",").every((k) => Boolean(currentPerms[k.trim()]));
  }
  return Boolean(currentPerms[expr]);
}

export function hasService(serviceKey) {
  if (!serviceKey || !serviceKey.trim()) return true;
  if (currentRole === "admin") return true;
  if (!Array.isArray(currentServices)) return false;
  return currentServices.includes(serviceKey.trim());
}

export function guardAction(permKey, callback, denyMessage = "คุณไม่มีสิทธิ์ดำเนินการในส่วนนี้") {
  if (isImpersonatingMode()) {
    alert("🔒 โหมดเข้าดูในฐานะผู้ใช้อื่น (ดูได้อย่างเดียว)\nไม่สามารถเพิ่ม แก้ไข หรือลบข้อมูลในนามบัญชีอื่นได้ครับ");
    return false;
  }
  if (!hasPerm(permKey)) {
    alert(`⛔ ${denyMessage}`);
    return false;
  }
  if (typeof callback === "function") return callback();
  return true;
}

export function applyPermissionsToDOM(root = document) {
  injectGuardStyles();
  renderImpersonateBannerIfNeeded();

  if (isImpersonatingMode()) {
    currentRole = localStorage.getItem("userRole") || "inspector";
    currentPerms = safeParseJSON(localStorage.getItem("userPermissions"), {});
    currentServices = safeParseJSON(localStorage.getItem("allowedServices"), []);
  }

  const targets = root.querySelectorAll("[data-perm], [data-service]");
  targets.forEach((el) => {
    const permExpr = el.getAttribute("data-perm");
    const serviceExpr = el.getAttribute("data-service");
    const strictAdmin = el.getAttribute("data-perm-strict") === "true";
    const mode = (el.getAttribute("data-perm-mode") || "hide").toLowerCase();
    const denyMsg = el.getAttribute("data-perm-deny-text") || "คุณไม่มีสิทธิ์ใช้งานปุ่มหรือเมนูนี้";

    const isAllowed = hasPerm(permExpr, strictAdmin) && hasService(serviceExpr);

    if (isAllowed) {
      el.removeAttribute("data-perm-hidden");
      if (el.getAttribute("data-perm-disabled") === "true") {
        el.removeAttribute("data-perm-disabled");
        el.removeAttribute("aria-disabled");
        if ("disabled" in el) el.disabled = false;
      }
      return;
    }

    if (mode === "remove") {
      el.remove();
    } else if (mode === "disable") {
      el.removeAttribute("data-perm-hidden");
      el.setAttribute("data-perm-disabled", "true");
      el.setAttribute("aria-disabled", "true");
      if ("disabled" in el) el.disabled = true;
      if (!el.getAttribute("title")) el.setAttribute("title", denyMsg);

      if (!el.dataset.permClickBound) {
        el.dataset.permClickBound = "1";
        el.addEventListener(
          "click",
          (e) => {
            if (el.getAttribute("data-perm-disabled") === "true") {
              e.preventDefault();
              e.stopImmediatePropagation();
              alert(`⛔ ${denyMsg}`);
            }
          },
          true
        );
      }
    } else {
      el.setAttribute("data-perm-hidden", "true");
    }
  });
}

function startDOMObserver() {
  if (!document.body) return;
  const observer = new MutationObserver(() => {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(() => {
      rafScheduled = false;
      applyPermissionsToDOM(document);
    });
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-perm", "data-service"]
  });
}

function initRealtimePermissionSync() {
  if (!auth || !db) return;

  onAuthStateChanged(auth, async (user) => {
    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }

    if (!user) {
      localStorage.removeItem("isImpersonating");
      localStorage.removeItem("impersonatedUserId");
      currentRole = localStorage.getItem("userRole") || "guest";
      currentPerms = {};
      currentServices = [];
      applyPermissionsToDOM(document);
      return;
    }

    let targetUid = user.uid;

    if (isImpersonatingMode()) {
      try {
        const realAdminSnap = await getDoc(doc(db, "users", user.uid));
        if (!realAdminSnap.exists() || realAdminSnap.data().role !== "admin") {
          localStorage.removeItem("isImpersonating");
          localStorage.removeItem("impersonatedUserId");
        } else {
          targetUid = localStorage.getItem("impersonatedUserId") || user.uid;
        }
      } catch {
        targetUid = localStorage.getItem("impersonatedUserId") || user.uid;
      }
    }

    unsubscribeUserDoc = onSnapshot(
      doc(db, "users", targetUid),
      (docSnap) => {
        if (!docSnap.exists()) return;
        const data = docSnap.data();

        currentRole = data.role || "inspector";
        currentPerms = data.permissions && typeof data.permissions === "object" ? data.permissions : {};
        currentServices = Array.isArray(data.allowedServices) ? data.allowedServices : [];

        localStorage.setItem("userRole", currentRole);
        localStorage.setItem("userPermissions", JSON.stringify(currentPerms));
        if (Array.isArray(data.allowedServices)) {
          localStorage.setItem("allowedServices", JSON.stringify(currentServices));
        }
        if (isImpersonatingMode() && data.name) {
          localStorage.setItem("inspectorName", data.name);
        }

        applyPermissionsToDOM(document);
      },
      (err) => {
        console.warn("PermGuard realtime sync warning:", err.message);
      }
    );
  });
}

window.PermGuard = {
  hasPerm,
  hasService,
  guardAction,
  exitImpersonation,
  isImpersonating: isImpersonatingMode,
  refresh: () => applyPermissionsToDOM(document),
  getPermissions: () => ({ ...currentPerms }),
  getRole: () => currentRole,
  schoolInfo: SCHOOL_INFO
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    initReadOnlyShieldForImpersonation();
    applyPermissionsToDOM(document);
    startDOMObserver();
    initRealtimePermissionSync();
  });
} else {
  initReadOnlyShieldForImpersonation();
  applyPermissionsToDOM(document);
  startDOMObserver();
  initRealtimePermissionSync();
}