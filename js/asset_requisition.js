// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, serverTimestamp, runTransaction
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// -------------------------------------------------------------
// 1. Firebase Setup (ดึงจาก firebase-config.js ประจำโดเมน)
// -------------------------------------------------------------
const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

// -------------------------------------------------------------
// 2. Global State
// -------------------------------------------------------------
let currentUserRole = localStorage.getItem('userRole') || 'guest';
let currentUserName = localStorage.getItem('inspectorName') || '';
let currentUserUid = '';
let isUserApprovedState = localStorage.getItem('isApproved') === 'true';
let currentUserPermissions = parseStoredJson('userPermissions', {});
let currentAllowedServices = parseStoredJson('allowedServices', null);
let assetServiceIds = [];

let unsubscribeUserDoc = null;
let isHandlingSuspension = false;
let isReqAuthReadyChecked = false;
let reqAuthGraceTimer = null;

let authorizedUids = [];
let authorizedNames = [];
let allSystemUsers = [];

let inventoryItems = [];
let allRequisitions = [];
let editingInventoryId = null;
let matchedExistingItemForAdd = null;
let stockInputManuallyEdited = false;

// ตะกร้าสแกนเบิก & ตัวจัดการกล้องร่วม
let scannedCart = [];
let activeQrInstance = null;
let activeQrElementId = '';
let availableCameras = [];
let lastScannedCode = '';
let lastScannedTime = 0;

function parseStoredJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

// -------------------------------------------------------------
// ป็อปอัพแจ้งเตือน / ยืนยัน / กรอกข้อมูล (แทน alert, confirm, prompt)
// -------------------------------------------------------------
function showSystemDialog({
  title = 'แจ้งเตือน',
  message = '',
  type = 'info',
  isConfirm = false,
  isPrompt = false,
  defaultValue = '1',
  promptType = 'number',
  confirmText = '',
  cancelText = 'ยกเลิก'
}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('customSystemDialog');
    if (!modal) {
      if (isPrompt) return resolve(prompt(message, defaultValue));
      if (isConfirm) return resolve(confirm(message));
      alert(message);
      return resolve(true);
    }

    const iconWrap = document.getElementById('dialogIconWrap');
    const iconEl = document.getElementById('dialogIcon');
    const titleEl = document.getElementById('dialogTitle');
    const msgEl = document.getElementById('dialogMessage');
    const promptWrap = document.getElementById('dialogPromptWrap');
    const promptInput = document.getElementById('dialogPromptInput');
    const cancelBtn = document.getElementById('dialogCancelBtn');
    const confirmBtn = document.getElementById('dialogConfirmBtn');

    const themeMap = {
      success: { bg: 'rgba(56, 161, 105, 0.16)', color: '#38a169', icon: 'fa-circle-check' },
      warning: { bg: 'rgba(214, 158, 46, 0.18)', color: '#d69e2e', icon: 'fa-triangle-exclamation' },
      danger:  { bg: 'rgba(229, 62, 62, 0.16)',  color: '#e53e3e', icon: 'fa-trash-can' },
      lock:    { bg: 'rgba(147, 51, 234, 0.16)', color: '#9333ea', icon: 'fa-lock' },
      restock: { bg: 'rgba(56, 161, 105, 0.16)', color: '#38a169', icon: 'fa-boxes-packing' },
      info:    { bg: 'rgba(49, 151, 149, 0.16)', color: 'var(--primary-color, #319795)', icon: 'fa-circle-info' }
    };
    const style = themeMap[type] || themeMap.info;

    iconWrap.style.background = style.bg;
    iconWrap.style.color = style.color;
    iconEl.className = `fa-solid ${style.icon}`;
    titleEl.textContent = title;
    msgEl.textContent = message;

    const showCancel = isConfirm || isPrompt;
    cancelBtn.style.display = showCancel ? 'inline-flex' : 'none';
    cancelBtn.textContent = cancelText;
    confirmBtn.textContent = confirmText || (isPrompt ? 'บันทึกจำนวน' : (isConfirm ? 'ยืนยัน' : 'ตกลง'));
    confirmBtn.style.background = type === 'danger' ? '#e53e3e' : '';

    if (isPrompt && promptWrap && promptInput) {
      promptWrap.style.display = 'block';
      promptInput.type = promptType;
      promptInput.value = defaultValue;
    } else if (promptWrap) {
      promptWrap.style.display = 'none';
    }

    const cleanup = (result) => {
      modal.style.display = 'none';
      if (promptInput) promptInput.onkeydown = null;
      resolve(result);
    };

    confirmBtn.onclick = () => {
      if (isPrompt && promptInput) {
        cleanup(promptInput.value);
      } else {
        cleanup(true);
      }
    };

    cancelBtn.onclick = () => cleanup(isPrompt ? null : false);

    modal.onclick = (e) => {
      if (e.target === modal && showCancel) {
        cleanup(isPrompt ? null : false);
      }
    };

    if (isPrompt && promptInput) {
      promptInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          cleanup(promptInput.value);
        }
      };
    }

    modal.style.display = 'flex';
    setTimeout(() => {
      if (isPrompt && promptInput) {
        promptInput.focus();
        promptInput.select();
      } else {
        confirmBtn.focus();
      }
    }, 50);
  });
}

window.showAssetSystemDialog = showSystemDialog;

// -------------------------------------------------------------
// 3. Permission & Helper Functions (แยกสิทธิ์แสดงปุ่ม vs สิทธิ์เขียนข้อมูล)
// -------------------------------------------------------------
function isImpersonationActive() {
  return localStorage.getItem('isImpersonating') === 'true' || Boolean(localStorage.getItem('impersonatedUserId'));
}

async function blockIfImpersonating(actionLabel = 'แก้ไขหรือเพิ่มข้อมูล') {
  if (!isImpersonationActive()) return false;
  await showSystemDialog({
    title: 'โหมดดูอย่างเดียว',
    message: `กำลังทดสอบสิทธิ์ในฐานะ: ${currentUserName || 'ผู้ใช้งาน'}\nไม่สามารถ${actionLabel}ในบัญชีนี้ได้`,
    type: 'lock'
  });
  return true;
}

function isAdminUser() {
  return currentUserRole === 'admin';
}

function isLoggedInAndApproved() {
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  if (!isLoggedIn) return false;
  if (isAdminUser()) return true;
  return isUserApprovedState === true;
}

function hasInventoryManageAccess() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (currentUserPermissions && typeof currentUserPermissions.canManageAssets === 'boolean') {
    if (currentUserPermissions.canManageAssets) return true;
  }
  if (currentUserUid && authorizedUids.includes(currentUserUid)) return true;
  if (currentUserName && authorizedNames.includes(currentUserName.trim())) return true;
  return false;
}

function canManageInventory() {
  if (isImpersonationActive()) return false;
  return hasInventoryManageAccess();
}

function canViewInventory() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (hasInventoryManageAccess()) return true;
  if (currentUserPermissions && typeof currentUserPermissions.canViewAssets === 'boolean') {
    return currentUserPermissions.canViewAssets === true;
  }
  return true;
}

function hasScanRequisitionAccess() {
  if (isAdminUser()) return true;
  if (!isLoggedInAndApproved()) return false;
  if (currentUserPermissions && typeof currentUserPermissions.canRequisitionAssets === 'boolean') {
    return currentUserPermissions.canRequisitionAssets === true;
  }
  return true;
}

function canScanRequisition() {
  if (isImpersonationActive()) return false;
  return hasScanRequisitionAccess();
}

async function enforceServiceStep1Access() {
  if (isAdminUser() || isImpersonationActive()) return true;
  if (!Array.isArray(currentAllowedServices)) return true;
  if (assetServiceIds.length === 0) return true;

  const hasServiceAccess = assetServiceIds.some(id => currentAllowedServices.includes(id));
  if (!hasServiceAccess) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์เข้าใช้งานบริการ',
      message: 'บัญชีของคุณไม่ได้รับสิทธิ์ให้เข้าใช้งาน "ระบบเบิกครุภัณฑ์"\nกรุณาติดต่อผู้ดูแลระบบ',
      type: 'warning'
    });
    const isSubPage = window.location.pathname.includes('/pages/');
    window.location.href = isSubPage ? '../index.html' : './index.html';
    return false;
  }
  return true;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatThaiTimestamp(ts) {
  if (!ts) return '-';
  const dateObj = ts.toDate ? ts.toDate() : new Date(ts);
  if (isNaN(dateObj.getTime())) return '-';
  return dateObj.toLocaleDateString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: '2-digit'
  }) + ' ' + dateObj.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) + ' น.';
}

function getMillisFromTimestamp(ts) {
  if (!ts) return 0;
  if (ts.toMillis) return ts.toMillis();
  const d = new Date(ts);
  return isNaN(d.getTime()) ? 0 : d.getTime();
}

function generateReqCode() {
  const now = new Date();
  const thaiYear = String(now.getFullYear() + 543).slice(-2);
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `REQ-${thaiYear}-${rand}`;
}

function showFirestoreAlert(msg) {
  const banner = document.getElementById('firestoreAlertBanner');
  if (!banner) return;
  if (!msg) {
    banner.style.display = 'none';
    return;
  }
  banner.style.display = 'block';
  banner.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${escapeHtml(msg)}`;
}

function playScanBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1050, ctx.currentTime);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch (e) {
    // ignore audio block
  }
}

// -------------------------------------------------------------
// Impersonation Banner ("กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: ... (โหมดดูอย่างเดียว)")
// -------------------------------------------------------------
async function exitImpersonationAndReturnAdmin() {
  const backup = parseStoredJson('adminBackupSession', null);
  if (backup) {
    localStorage.setItem('inspectorName', backup.inspectorName || 'ผู้ดูแลระบบ');
    if (backup.username) localStorage.setItem('username', backup.username);
    localStorage.setItem('userRole', backup.userRole || 'admin');
    localStorage.setItem('isApproved', backup.isApproved !== undefined ? String(backup.isApproved) : 'true');
    localStorage.setItem('assignedRooms', backup.assignedRooms || '[]');
    localStorage.setItem('userPermissions', backup.userPermissions || '{}');
    if (backup.allowedServices) {
      localStorage.setItem('allowedServices', backup.allowedServices);
    } else {
      localStorage.removeItem('allowedServices');
    }
    if (backup.currentUserId) {
      localStorage.setItem('currentUserId', backup.currentUserId);
    }
  } else if (auth && auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, 'users', auth.currentUser.uid));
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
    } catch (_) {}
  } else {
    localStorage.setItem('userRole', 'admin');
    localStorage.setItem('isApproved', 'true');
  }

  localStorage.setItem('isInspectorLoggedIn', 'true');
  localStorage.removeItem('isImpersonating');
  localStorage.removeItem('impersonatedUserId');
  localStorage.removeItem('adminBackupSession');

  const isSubPage = window.location.pathname.includes('/pages/');
  window.location.href = backup?.adminReturnUrl || (isSubPage ? './admin.html' : './pages/admin.html');
}

function renderImpersonationBanner() {
  const existing = document.getElementById('impersonationBanner') || document.getElementById('impersonationTopBanner');
  if (!isImpersonationActive()) {
    document.body.classList.remove('is-impersonating');
    if (existing) existing.remove();
    return;
  }

  document.body.classList.add('is-impersonating');
  const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';

  if (existing) {
    const nameSpan = existing.querySelector('.impersonation-target-name') || existing.querySelector('#impBannerUserName');
    if (nameSpan) nameSpan.textContent = targetName;
    return;
  }

  const banner = document.createElement('div');
  banner.id = 'impersonationBanner';
  banner.className = 'impersonation-banner no-print';
  banner.style.cssText = `
    position: sticky; top: 0; z-index: 9998; width: 100%;
    background: linear-gradient(90deg, #6b21a8 0%, #7e22ce 50%, #9333ea 100%);
    color: #ffffff; padding: 8px 20px;
    display: flex; justify-content: space-between; align-items: center; gap: 12px;
    font-size: 0.9rem; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
    font-family: 'Kanit', sans-serif;
  `;
  banner.innerHTML = `
    <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
      <i class="fa-solid fa-eye" style="font-size: 1rem; flex-shrink: 0;"></i>
      <span style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: 0.2px;">
        กำลังดูหน้าจอและทดสอบสิทธิ์ในฐานะ: <strong class="impersonation-target-name" style="font-weight: 700;">${escapeHtml(targetName)}</strong> (โหมดดูอย่างเดียว)
      </span>
    </div>
    <button type="button" id="exitImpersonationBtn" style="
      background: #ffffff; color: #6b21a8; border: none;
      padding: 6px 14px; border-radius: 8px;
      font-weight: 600; font-size: 0.85rem; cursor: pointer;
      flex-shrink: 0; display: inline-flex; align-items: center; gap: 6px;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.18);
      font-family: 'Kanit', sans-serif;
      transition: transform 0.15s ease, box-shadow 0.15s ease;
    ">
      <i class="fa-solid fa-rotate-left"></i>
      <span>กลับสู่โหมดแอดมิน</span>
    </button>
  `;
  document.body.prepend(banner);

  const exitBtn = banner.querySelector('#exitImpersonationBtn');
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

// -------------------------------------------------------------
// 4. Unified Camera Engine (ใช้ได้ทั้งหน้าเบิก และหน้าเพิ่มครุภัณฑ์)
// -------------------------------------------------------------
async function stopAllCameras() {
  if (activeQrInstance) {
    try {
      await activeQrInstance.stop();
    } catch (e) {
      // ignore if already stopped
    }
    try {
      activeQrInstance.clear();
    } catch (e) {
      // ignore clear
    }
    activeQrInstance = null;
    activeQrElementId = '';
  }
}

async function startCameraInElement({ elementId, dropdownId, statusId, preferredCameraId, onDecoded }) {
  const statusEl = document.getElementById(statusId);
  const camSelect = document.getElementById(dropdownId);

  if (!window.isSecureContext) {
    if (statusEl) {
      statusEl.style.color = '#e53e3e';
      statusEl.textContent = '⚠️ เบราว์เซอร์บล็อกกล้องเนื่องจากไม่ได้เปิดผ่าน HTTPS';
    }
    return false;
  }

  if (!window.Html5Qrcode) {
    if (statusEl) {
      statusEl.style.color = '#e53e3e';
      statusEl.textContent = '❌ ไม่สามารถโหลดไลบรารีกล้องได้ กรุณาตรวจสอบอินเทอร์เน็ต';
    }
    return false;
  }

  await stopAllCameras();

  if (statusEl) {
    statusEl.style.color = 'var(--primary-color)';
    statusEl.textContent = '🔄 กำลังขอสิทธิ์และเชื่อมต่อกล้อง...';
  }

  try {
    if (availableCameras.length === 0) {
      availableCameras = await window.Html5Qrcode.getCameras();
    }

    if (camSelect && availableCameras.length > 0) {
      camSelect.innerHTML = availableCameras.map((cam, idx) =>
        `<option value="${cam.id}">${escapeHtml(cam.label || `กล้องตัวที่ ${idx + 1}`)}</option>`
      ).join('');
    }

    let cameraConfig = { facingMode: "environment" };
    if (preferredCameraId) {
      cameraConfig = preferredCameraId;
      if (camSelect) camSelect.value = preferredCameraId;
    } else if (availableCameras.length > 0) {
      const backCam = availableCameras.find(c => /back|rear|environment/i.test(c.label));
      const chosenCam = backCam || availableCameras[0];
      cameraConfig = chosenCam.id;
      if (camSelect) camSelect.value = chosenCam.id;
    }

    const formats = window.Html5QrcodeSupportedFormats ? [
      window.Html5QrcodeSupportedFormats.CODE_128,
      window.Html5QrcodeSupportedFormats.CODE_39,
      window.Html5QrcodeSupportedFormats.EAN_13,
      window.Html5QrcodeSupportedFormats.EAN_8,
      window.Html5QrcodeSupportedFormats.UPC_A,
      window.Html5QrcodeSupportedFormats.ITF,
      window.Html5QrcodeSupportedFormats.CODABAR,
      window.Html5QrcodeSupportedFormats.QR_CODE
    ] : undefined;

    activeQrInstance = new window.Html5Qrcode(elementId, {
      formatsToSupport: formats,
      experimentalFeatures: { useBarCodeDetectorIfSupported: true },
      verbose: false
    });
    activeQrElementId = elementId;

    const scanConfig = {
      fps: 15,
      qrbox: (viewfinderWidth, viewfinderHeight) => {
        const w = Math.min(Math.floor(viewfinderWidth * 0.85), 340);
        const h = Math.min(Math.floor(viewfinderHeight * 0.55), 150);
        return { width: Math.max(w, 200), height: Math.max(h, 100) };
      }
    };

    await activeQrInstance.start(
      cameraConfig,
      scanConfig,
      (decodedText) => {
        const now = Date.now();
        if (decodedText === lastScannedCode && now - lastScannedTime < 2000) return;
        lastScannedCode = decodedText;
        lastScannedTime = now;
        onDecoded(decodedText);
      },
      () => {}
    );

    if (statusEl) {
      statusEl.style.color = '#38a169';
      statusEl.textContent = '📷 เชื่อมต่อกล้องสำเร็จ! นำป้ายบาร์โค้ดมาส่องในกรอบได้เลย';
    }
    return true;
  } catch (err) {
    console.warn("Camera start error:", err);
    activeQrInstance = null;
    activeQrElementId = '';
    if (camSelect && availableCameras.length === 0) {
      camSelect.innerHTML = `<option value="">ไม่พบกล้อง หรือไม่ได้รับอนุญาต</option>`;
    }
    if (statusEl) {
      statusEl.style.color = '#d69e2e';
      statusEl.textContent = `⚠️ เชื่อมต่อกล้องไม่สำเร็จ (${err?.message || 'ไม่ได้รับอนุญาตใช้กล้อง'})`;
    }
    return false;
  }
}

// -------------------------------------------------------------
// 5. Auth & Role View Switcher
// -------------------------------------------------------------
async function updateRoleAndUI() {
  renderImpersonationBanner();

  const isImp = isImpersonationActive();
  const isInspectorLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true' || isImp;
  const fullName = localStorage.getItem('inspectorName') || localStorage.getItem('username') || 'ผู้ตรวจสอบ';
  const userRole = localStorage.getItem('userRole') || 'guest';

  currentUserRole = isInspectorLoggedIn ? userRole : 'guest';
  currentUserName = isInspectorLoggedIn ? fullName : '';
  isUserApprovedState = localStorage.getItem('isApproved') === 'true' || isAdminUser();
  currentUserPermissions = parseStoredJson('userPermissions', {});
  currentAllowedServices = parseStoredJson('allowedServices', null);

  if (isInspectorLoggedIn && !(await enforceServiceStep1Access())) {
    return;
  }

  const loginTriggerBtn = document.getElementById('loginTriggerBtn');
  if (loginTriggerBtn) {
    if (isInspectorLoggedIn) {
      loginTriggerBtn.classList.remove('guest-mode');
      loginTriggerBtn.classList.add('inspector-mode');
      if (isImp) {
        loginTriggerBtn.title = 'กำลังอยู่ในโหมดดูอย่างเดียว';
        loginTriggerBtn.innerHTML = `<i class="fa-solid fa-eye"></i> <span id="userStatusText">${escapeHtml(fullName)} (โหมดดูอย่างเดียว)</span>`;
      } else {
        loginTriggerBtn.title = 'คลิกเพื่อออกจากระบบ';
        loginTriggerBtn.innerHTML = `<i class="fa-solid fa-user-check"></i> <span id="userStatusText">${escapeHtml(fullName)} (ออกจากระบบ)</span>`;
      }
    } else {
      loginTriggerBtn.classList.remove('inspector-mode');
      loginTriggerBtn.classList.add('guest-mode');
      loginTriggerBtn.title = 'คลิกเพื่อเข้าสู่ระบบ';
      loginTriggerBtn.innerHTML = `<i class="fa-solid fa-user-shield"></i> <span id="userStatusText">ผู้เยี่ยมชม (เข้าสู่ระบบ)</span>`;
    }
  }

  const settingsBtn = document.getElementById('settingsBtn');
  if (settingsBtn) {
    settingsBtn.title = isImp
      ? 'โหมดดูอย่างเดียว (ไม่สามารถเปิดตั้งค่าบัญชีของผู้อื่นได้)'
      : 'ตั้งค่าระบบ';
  }

  const showManageButtons = hasInventoryManageAccess();
  const showScanButtons = hasScanRequisitionAccess();
  const canView = canViewInventory();
  const isAdmin = isAdminUser();

  const roleBadge = document.getElementById('roleBadgeHeader');
  const addItemBtn = document.getElementById('openAddItemModalBtn');
  const permBtn = document.getElementById('openPermissionsModalBtn');
  const exportBtn = document.getElementById('exportAllCsvBtn');
  const backofficeSec = document.getElementById('managerBackofficeSection');
  const memberSec = document.getElementById('memberScanOnlySection');
  const backofficeScanBtn = document.getElementById('openScannerModalBtn');
  const memberScanBtn = document.getElementById('memberHeroScanBtn');
  const bottomScanBtn = document.getElementById('bottomNavScanBtn');

  if (addItemBtn) {
    addItemBtn.style.display = showManageButtons ? 'inline-flex' : 'none';
    addItemBtn.title = isImp ? 'โหมดดูอย่างเดียว (ไม่สามารถเพิ่มข้อมูลในบัญชีนี้ได้)' : 'เพิ่มครุภัณฑ์เข้าคลัง';
  }
  if (permBtn) {
    permBtn.style.display = isAdmin ? 'inline-flex' : 'none';
    permBtn.title = isImp ? 'โหมดดูอย่างเดียว (ไม่สามารถแก้ไขสิทธิ์ในบัญชีนี้ได้)' : 'กำหนดสิทธิ์ผู้ดูแลคลัง';
  }
  if (exportBtn) {
    exportBtn.style.display = (showManageButtons || canView) ? 'inline-flex' : 'none';
  }

  [backofficeScanBtn, memberScanBtn, bottomScanBtn].forEach(btn => {
    if (!btn) return;
    if (!isInspectorLoggedIn) {
      btn.style.display = 'inline-flex';
      btn.disabled = false;
      btn.style.opacity = '1';
      btn.title = 'กรุณาเข้าสู่ระบบก่อนทำรายการสแกนเบิก';
    } else if (showScanButtons) {
      btn.style.display = 'inline-flex';
      btn.disabled = false;
      btn.style.opacity = '1';
      btn.title = isImp
        ? 'โหมดดูอย่างเดียว (ไม่สามารถสแกนเบิกในบัญชีนี้ได้)'
        : 'เปิดกล้องสแกนบาร์โค้ดเบิกครุภัณฑ์';
    } else {
      btn.style.display = 'none';
    }
  });

  const noScanNoticeId = 'noRequisitionPermNotice';
  let noScanNotice = document.getElementById(noScanNoticeId);
  if (isInspectorLoggedIn && isUserApprovedState && !showScanButtons) {
    if (!noScanNotice) {
      noScanNotice = document.createElement('div');
      noScanNotice.id = noScanNoticeId;
      noScanNotice.style.cssText = `
        background: rgba(237, 137, 54, 0.14); border: 1px solid rgba(237, 137, 54, 0.45);
        color: #dd6b20; padding: 10px 14px; border-radius: 12px; font-size: 0.86rem;
        display: flex; align-items: center; gap: 8px;
      `;
      const mainTarget = backofficeSec?.parentNode || memberSec?.parentNode;
      if (mainTarget) mainTarget.insertBefore(noScanNotice, backofficeSec || memberSec);
    }
    noScanNotice.innerHTML = `<i class="fa-solid fa-lock"></i> <span>บัญชีของคุณได้รับสิทธิ์ดูข้อมูลเท่านั้น (ปิดสิทธิ์การสแกนเบิกครุภัณฑ์ไว้)</span>`;
  } else if (noScanNotice) {
    noScanNotice.remove();
  }

  if (showManageButtons || canView) {
    if (roleBadge) {
      if (isImp) {
        roleBadge.textContent = 'โหมดดูอย่างเดียว (ทดสอบสิทธิ์)';
      } else if (isAdmin) {
        roleBadge.textContent = 'ผู้ดูแลระบบ (Admin)';
      } else if (showManageButtons) {
        roleBadge.textContent = 'ผู้ได้รับสิทธิ์จัดการคลัง';
      } else {
        roleBadge.textContent = showScanButtons ? 'สมาชิก (ดูคลัง & สแกนเบิก)' : 'สมาชิก (ดูข้อมูลคลังอย่างเดียว)';
      }
    }
    if (backofficeSec) backofficeSec.style.display = 'flex';
    if (memberSec) memberSec.style.display = 'none';
    renderBackofficeData();
  } else {
    if (roleBadge) {
      roleBadge.textContent = isInspectorLoggedIn ? 'สมาชิก (สแกนเบิกครุภัณฑ์)' : 'ผู้เยี่ยมชม';
    }
    if (backofficeSec) backofficeSec.style.display = 'none';
    if (memberSec) memberSec.style.display = 'flex';
    renderMyOwnLogs();
  }
}

async function handleLogoutFromPage() {
  if (await blockIfImpersonating('ออกจากระบบ')) return;
  const isConfirmed = await showSystemDialog({
    title: 'ยืนยันการออกจากระบบ',
    message: `คุณต้องการออกจากระบบ (${currentUserName || 'ผู้ใช้งาน'}) ใช่หรือไม่?`,
    type: 'warning',
    isConfirm: true,
    confirmText: 'ออกจากระบบ'
  });
  if (!isConfirmed) return;

  if (unsubscribeUserDoc) {
    unsubscribeUserDoc();
    unsubscribeUserDoc = null;
  }
  try {
    await signOut(auth);
  } catch (err) {
    console.warn("Firebase signOut warning:", err);
  }
  localStorage.setItem('isInspectorLoggedIn', 'false');
  localStorage.setItem('userRole', 'guest');
  localStorage.setItem('isApproved', 'false');
  localStorage.removeItem('inspectorName');
  localStorage.removeItem('username');
  localStorage.removeItem('assignedRooms');
  localStorage.removeItem('userPermissions');
  localStorage.removeItem('allowedServices');
  localStorage.removeItem('isImpersonating');
  localStorage.removeItem('impersonatedUserId');
  localStorage.removeItem('adminBackupSession');
  currentUserUid = '';
  await updateRoleAndUI();
}

// -------------------------------------------------------------
// 6. Render Back-office (คลังครุภัณฑ์ + ประวัติการเบิกทั้งหมด)
// -------------------------------------------------------------
function renderBackofficeData() {
  const showManageButtons = hasInventoryManageAccess();
  const totalTypes = inventoryItems.length;
  const availableUnits = inventoryItems.reduce((sum, it) => sum + (Number(it.stockQty) || 0), 0);
  const totalUnits = inventoryItems.reduce((sum, it) => sum + (Number(it.totalQty) || 0), 0);
  const withdrawnUnits = Math.max(0, totalUnits - availableUnits);

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  setTxt('statItemTypes', totalTypes);
  setTxt('statAvailableUnits', availableUnits);
  setTxt('statWithdrawnUnits', withdrawnUnits);
  setTxt('statTotalReqLogs', allRequisitions.length);

  // Inventory Table
  const tbody = document.getElementById('inventoryTableBody');
  if (tbody) {
    const keyword = (document.getElementById('searchInventoryInput')?.value || '').trim().toLowerCase();
    const filteredItems = inventoryItems.filter(it => {
      if (!keyword) return true;
      return `${it.barcode} ${it.name} ${it.category} ${it.location}`.toLowerCase().includes(keyword);
    });

    if (filteredItems.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; padding: 24px; color: var(--textarea-read);">${showManageButtons ? 'ยังไม่มีรายการครุภัณฑ์ในคลัง กดปุ่ม <strong>"เพิ่มครุภัณฑ์เข้าคลัง"</strong> ด้านบน' : 'ไม่พบรายการครุภัณฑ์ในคลัง'}</td></tr>`;
    } else {
      tbody.innerHTML = filteredItems.map(it => {
        const total = Number(it.totalQty) || 0;
        const stock = Number(it.stockQty) || 0;
        const out = Math.max(0, total - stock);
        const unit = escapeHtml(it.unit || 'ชิ้น');

        let statusBadge = `<span class="badge badge-ok"><i class="fa-solid fa-check"></i> พร้อมเบิก</span>`;
        if (stock <= 0) {
          statusBadge = `<span class="badge badge-out"><i class="fa-solid fa-xmark"></i> หมดสต็อก</span>`;
        } else if (stock <= 2) {
          statusBadge = `<span class="badge badge-low"><i class="fa-solid fa-triangle-exclamation"></i> ใกล้หมด</span>`;
        }

        const actionsHtml = showManageButtons ? `
          <button type="button" class="btn btn-outline" data-restock-id="${it.id}" title="เติมสต็อก" style="padding: 4px 8px; font-size: 0.78rem; color: #38a169;">
            <i class="fa-solid fa-plus"></i> เติมของ
          </button>
          <button type="button" class="btn btn-outline" data-barcode-print-id="${it.id}" title="พิมพ์ป้ายบาร์โค้ด" style="padding: 4px 8px; font-size: 0.78rem; color: var(--primary-color);">
            <i class="fa-solid fa-barcode"></i> บาร์โค้ด
          </button>
          <button type="button" class="btn btn-outline" data-edit-item-id="${it.id}" title="แก้ไข" style="padding: 4px 8px; font-size: 0.78rem;">
            <i class="fa-solid fa-pen"></i>
          </button>
          <button type="button" class="btn btn-outline" data-del-item-id="${it.id}" title="ลบรายการ" style="padding: 4px 8px; font-size: 0.78rem; color: #e53e3e;">
            <i class="fa-solid fa-trash"></i>
          </button>
        ` : `
          <button type="button" class="btn btn-outline" data-barcode-print-id="${it.id}" title="ดูป้ายบาร์โค้ด" style="padding: 4px 8px; font-size: 0.78rem; color: var(--primary-color);">
            <i class="fa-solid fa-barcode"></i> บาร์โค้ด
          </button>
        `;

        return `
          <tr>
            <td><code style="background: var(--badge-bg); color: var(--badge-text); padding: 3px 8px; border-radius: 6px; font-weight: 600;">${escapeHtml(it.barcode)}</code></td>
            <td>
              <div style="font-weight: 500; color: var(--header-text);">${escapeHtml(it.name)}</div>
              ${it.location ? `<div style="font-size: 0.76rem; color: var(--textarea-read);"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(it.location)}</div>` : ''}
            </td>
            <td style="color: var(--textarea-read);">${escapeHtml(it.category || '-')}</td>
            <td style="text-align: center;">${total} ${unit}</td>
            <td style="text-align: center; color: #d69e2e; font-weight: 500;">${out} ${unit}</td>
            <td style="text-align: center; font-weight: 700; color: ${stock > 0 ? '#38a169' : '#e53e3e'};">${stock} ${unit}</td>
            <td>${statusBadge}</td>
            <td style="text-align: right; white-space: nowrap;">
              ${actionsHtml}
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  // All Requisition Logs (Tab 2)
  const allLogsBox = document.getElementById('allLogsContainer');
  if (allLogsBox) {
    const logKeyword = (document.getElementById('searchLogsInput')?.value || '').trim().toLowerCase();
    const filteredLogs = allRequisitions.filter(req => {
      if (!logKeyword) return true;
      const itemsStr = (req.items || []).map(i => `${i.name} ${i.barcode}`).join(' ').toLowerCase();
      return `${req.reqCode} ${req.requester} ${req.department} ${itemsStr}`.toLowerCase().includes(logKeyword);
    });

    if (filteredLogs.length === 0) {
      allLogsBox.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--textarea-read);">ยังไม่มีประวัติการเบิกครุภัณฑ์</div>`;
    } else {
      allLogsBox.innerHTML = filteredLogs.map(req => renderSingleSlipCard(req, showManageButtons)).join('');
    }
  }

  // Grouped By Person (Tab 3)
  const groupedBox = document.getElementById('groupedByPersonContainer');
  if (groupedBox) {
    if (allRequisitions.length === 0) {
      groupedBox.innerHTML = `<div style="text-align: center; padding: 24px; color: var(--textarea-read);">ยังไม่มีข้อมูลผู้เบิกครุภัณฑ์</div>`;
    } else {
      const personMap = {};
      allRequisitions.forEach(req => {
        const personName = (req.requester || 'ไม่ระบุชื่อ').trim();
        if (!personMap[personName]) {
          personMap[personName] = {
            requester: personName,
            departments: new Set(),
            totalSlips: 0,
            itemsList: []
          };
        }
        if (req.department) personMap[personName].departments.add(req.department);
        personMap[personName].totalSlips += 1;
        (req.items || []).forEach(it => {
          personMap[personName].itemsList.push({
            ...it,
            reqCode: req.reqCode,
            department: req.department,
            timeText: formatThaiTimestamp(req.createdAt)
          });
        });
      });

      groupedBox.innerHTML = Object.values(personMap).map(person => `
        <div style="background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 12px; padding: 14px;">
          <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 10px;">
            <div>
              <strong style="font-size: 1rem; color: var(--primary-color);"><i class="fa-solid fa-user-tie"></i> ${escapeHtml(person.requester)}</strong>
              <span style="font-size: 0.8rem; color: var(--textarea-read); margin-left: 8px;">(${[...person.departments].join(', ') || 'ไม่ระบุแผนก'})</span>
            </div>
            <span class="badge badge-ok">เบิกทั้งหมด ${person.totalSlips} ครั้ง (${person.itemsList.length} รายการ)</span>
          </div>
          <div style="overflow-x: auto;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>วันที่เบิก</th>
                  <th>เลขที่ใบเบิก</th>
                  <th>รหัสบาร์โค้ด</th>
                  <th>รายการครุภัณฑ์ที่เบิก</th>
                  <th style="text-align: center;">จำนวน</th>
                  <th>แผนก/ห้อง</th>
                </tr>
              </thead>
              <tbody>
                ${person.itemsList.map(it => `
                  <tr>
                    <td style="color: var(--textarea-read); font-size: 0.8rem;">${it.timeText}</td>
                    <td style="color: var(--primary-color); font-weight: 500;">${escapeHtml(it.reqCode)}</td>
                    <td><code>${escapeHtml(it.barcode || '-')}</code></td>
                    <td style="color: var(--header-text); font-weight: 500;">${escapeHtml(it.name)}</td>
                    <td style="text-align: center; font-weight: 600; color: #d69e2e;">${it.qty} ${escapeHtml(it.unit || 'ชิ้น')}</td>
                    <td style="color: var(--text-main);">${escapeHtml(it.department || '-')}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `).join('');
    }
  }
}

function renderSingleSlipCard(req, allowRestore) {
  const itemsRows = (req.items || []).map((it, i) => `
    <tr>
      <td style="width: 40px; text-align: center;">${i + 1}</td>
      <td><code>${escapeHtml(it.barcode || '-')}</code></td>
      <td style="color: var(--header-text); font-weight: 500;">${escapeHtml(it.name)}</td>
      <td style="text-align: center; font-weight: 600; color: #38a169;">${it.qty} ${escapeHtml(it.unit || 'ชิ้น')}</td>
    </tr>
  `).join('');

  return `
    <div style="background: var(--modal-list-bg); border: 1px solid var(--modal-border); border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 10px;">
      <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 8px;">
        <div>
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <strong style="color: var(--primary-color);">${escapeHtml(req.reqCode)}</strong>
            <span class="badge badge-ok"><i class="fa-solid fa-check-circle"></i> สแกนเบิกสำเร็จ</span>
            <span style="font-size: 0.78rem; color: var(--textarea-read);">${formatThaiTimestamp(req.createdAt)}</span>
          </div>
          <div style="font-size: 0.85rem; color: var(--text-main); margin-top: 4px;">
            <i class="fa-solid fa-user-tie" style="color: var(--primary-color);"></i> ผู้เบิก: <strong>${escapeHtml(req.requester)}</strong>
            &nbsp;|&nbsp; <i class="fa-solid fa-building" style="color: #d69e2e;"></i> แผนก/ห้อง: <strong>${escapeHtml(req.department || '-')}</strong>
          </div>
        </div>
        <div style="display: flex; gap: 6px;">
          <button type="button" class="btn btn-outline" data-print-slip-id="${req.id}" style="padding: 4px 10px; font-size: 0.78rem;">
            <i class="fa-solid fa-print"></i> พิมพ์ใบเบิก
          </button>
          ${allowRestore ? `
            <button type="button" class="btn btn-outline" data-cancel-restore-id="${req.id}" title="ยกเลิกใบเบิกและคืนยอดเข้าคลัง" style="padding: 4px 10px; font-size: 0.78rem; color: #e53e3e; border-color: rgba(229,62,62,0.4);">
              <i class="fa-solid fa-rotate-left"></i> ยกเลิก & คืนสต็อก
            </button>
          ` : ''}
        </div>
      </div>
      <div style="overflow-x: auto;">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width: 40px; text-align: center;">#</th>
              <th>บาร์โค้ด</th>
              <th>รายการครุภัณฑ์</th>
              <th style="text-align: center;">จำนวนเบิก</th>
            </tr>
          </thead>
          <tbody>${itemsRows}</tbody>
        </table>
      </div>
    </div>
  `;
}

// -------------------------------------------------------------
// 7. Render Member's Own History
// -------------------------------------------------------------
function renderMyOwnLogs() {
  const container = document.getElementById('myOwnLogsContainer');
  if (!container) return;

  const myLogs = allRequisitions.filter(req => {
    if (currentUserUid && req.requesterUid === currentUserUid) return true;
    if (currentUserName && req.requester && req.requester.includes(currentUserName)) return true;
    return false;
  });

  if (myLogs.length === 0) {
    container.innerHTML = `<div style="text-align: center; padding: 20px; color: var(--textarea-read); font-size: 0.86rem;">ยังไม่มีประวัติการเบิกครุภัณฑ์ของท่าน กดปุ่มเปิดกล้องสแกนบาร์โค้ดด้านบนเพื่อเริ่มเบิกได้เลยครับ</div>`;
    return;
  }

  container.innerHTML = myLogs.map(req => renderSingleSlipCard(req, false)).join('');
}

// -------------------------------------------------------------
// 8. Withdraw Modal: Barcode Scanner & Transaction
// -------------------------------------------------------------
function addBarcodeToCart(rawCode) {
  const cleanCode = String(rawCode || '').trim().toUpperCase();
  if (!cleanCode) return;

  const foundItem = inventoryItems.find(it => String(it.barcode || '').trim().toUpperCase() === cleanCode);
  const statusMsg = document.getElementById('scannerStatusMsg');
  const readerWrap = document.getElementById('qrReaderWrapper');

  if (!foundItem) {
    if (statusMsg) {
      statusMsg.style.color = '#e53e3e';
      statusMsg.textContent = `❌ สแกนพบรหัส "${cleanCode}" แต่ไม่พบในคลังครุภัณฑ์`;
    }
    return;
  }

  const availableStock = Number(foundItem.stockQty) || 0;
  if (availableStock <= 0) {
    if (statusMsg) {
      statusMsg.style.color = '#e53e3e';
      statusMsg.textContent = `⚠️ "${foundItem.name}" (${cleanCode}) หมดสต็อกแล้ว (คงเหลือ 0)`;
    }
    return;
  }

  const existingIndex = scannedCart.findIndex(c => c.itemId === foundItem.id);
  if (existingIndex !== -1) {
    if (scannedCart[existingIndex].qty + 1 > availableStock) {
      if (statusMsg) {
        statusMsg.style.color = '#d69e2e';
        statusMsg.textContent = `⚠️ "${foundItem.name}" คงเหลือในคลังสูงสุด ${availableStock} ${foundItem.unit || 'ชิ้น'}`;
      }
      return;
    }
    scannedCart[existingIndex].qty += 1;
  } else {
    scannedCart.push({
      itemId: foundItem.id,
      barcode: foundItem.barcode,
      name: foundItem.name,
      unit: foundItem.unit || 'ชิ้น',
      maxStock: availableStock,
      qty: 1
    });
  }

  playScanBeep();
  if (readerWrap) {
    readerWrap.classList.add('scan-flash-success');
    setTimeout(() => readerWrap.classList.remove('scan-flash-success'), 450);
  }

  if (statusMsg) {
    statusMsg.style.color = '#38a169';
    statusMsg.textContent = `✅ สแกนสำเร็จ: เพิ่ม "${foundItem.name}" (${foundItem.barcode}) ลงรายการเบิกแล้ว`;
  }
  renderScannedCart();
}

function renderScannedCart() {
  const box = document.getElementById('scannedCartList');
  if (!box) return;

  if (scannedCart.length === 0) {
    box.innerHTML = `<div style="font-size: 0.82rem; color: var(--textarea-read); text-align: center; padding: 10px;">ยังไม่มีรายการ นำป้ายบาร์โค้ดมาส่องหน้ากล้องได้เลย</div>`;
    return;
  }

  box.innerHTML = scannedCart.map((item, idx) => `
    <div style="background: var(--card-bg); border: 1px solid var(--primary-color); border-radius: 10px; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
      <div>
        <div style="font-size: 0.88rem; font-weight: 500; color: var(--modal-text);">${escapeHtml(item.name)}</div>
        <div style="font-size: 0.76rem; color: var(--primary-color);">บาร์โค้ด: ${escapeHtml(item.barcode)} | คงเหลือในคลัง: ${item.maxStock} ${escapeHtml(item.unit)}</div>
      </div>
      <div style="display: flex; align-items: center; gap: 6px;">
        <input type="number" data-cart-qty-idx="${idx}" value="${item.qty}" min="1" max="${item.maxStock}" class="form-control" style="width: 68px; padding: 4px 6px; text-align: center;" />
        <span style="font-size: 0.8rem; color: var(--textarea-read);">${escapeHtml(item.unit)}</span>
        <button type="button" data-remove-cart-idx="${idx}" style="background: none; border: none; color: #e53e3e; cursor: pointer; padding: 4px;">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </div>
    </div>
  `).join('');
}

async function openBarcodeScannerModal() {
  if (await blockIfImpersonating('สแกนเบิกครุภัณฑ์')) return;
  const isLoggedIn = localStorage.getItem('isInspectorLoggedIn') === 'true';
  if (!isLoggedIn) {
    await showSystemDialog({
      title: 'กรุณาเข้าสู่ระบบ',
      message: 'กรุณาเข้าสู่ระบบก่อนทำรายการสแกนเบิกครุภัณฑ์ครับ',
      type: 'warning'
    });
    return;
  }
  if (!canScanRequisition()) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์ทำรายการเบิก',
      message: 'บัญชีของคุณไม่ได้รับสิทธิ์ให้ทำรายการสแกนเบิกครุภัณฑ์\nกรุณาติดต่อผู้ดูแลระบบเพื่อเปิดสิทธิ์',
      type: 'warning'
    });
    return;
  }

  scannedCart = [];
  lastScannedCode = '';
  renderScannedCart();

  const reqInput = document.getElementById('scanRequesterInput');
  const deptInput = document.getElementById('scanDeptRoomInput');
  const manualInput = document.getElementById('manualBarcodeInput');

  if (reqInput) reqInput.value = (currentUserName && currentUserName !== 'ผู้เยี่ยมชม') ? currentUserName : '';
  if (deptInput) deptInput.value = '';
  if (manualInput) manualInput.value = '';

  document.getElementById('barcodeScannerModal').style.display = 'flex';
  await startCameraInElement({
    elementId: 'qrReaderBox',
    dropdownId: 'cameraSelectDropdown',
    statusId: 'scannerStatusMsg',
    onDecoded: (code) => addBarcodeToCart(code)
  });
}

async function closeBarcodeScannerModal() {
  await stopAllCameras();
  document.getElementById('barcodeScannerModal').style.display = 'none';
}

async function confirmBarcodeWithdrawal() {
  if (await blockIfImpersonating('ยืนยันเบิกครุภัณฑ์')) return;
  if (!canScanRequisition()) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์ทำรายการเบิก',
      message: 'บัญชีของคุณไม่ได้รับสิทธิ์ให้ทำรายการเบิกครุภัณฑ์',
      type: 'warning'
    });
    return;
  }

  const requester = (document.getElementById('scanRequesterInput')?.value || '').trim();
  const department = (document.getElementById('scanDeptRoomInput')?.value || '').trim();

  if (scannedCart.length === 0) {
    await showSystemDialog({
      title: 'ยังไม่มีรายการครุภัณฑ์',
      message: 'กรุณาสแกนบาร์โค้ดรายการครุภัณฑ์อย่างน้อย 1 รายการครับ',
      type: 'warning'
    });
    return;
  }
  if (!requester) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณาระบุชื่อผู้เบิกครุภัณฑ์ครับ',
      type: 'warning'
    });
    document.getElementById('scanRequesterInput')?.focus();
    return;
  }
  if (!department) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณาระบุแผนก / ห้องเรียนที่นำไปใช้งานครับ',
      type: 'warning'
    });
    document.getElementById('scanDeptRoomInput')?.focus();
    return;
  }

  const btn = document.getElementById('confirmBarcodeWithdrawBtn');
  if (btn) btn.disabled = true;

  try {
    const reqCode = generateReqCode();

    await runTransaction(db, async (transaction) => {
      const itemRefs = scannedCart.map(c => doc(db, "asset_inventory", c.itemId));
      const itemSnaps = await Promise.all(itemRefs.map(ref => transaction.get(ref)));

      itemSnaps.forEach((snap, i) => {
        if (!snap.exists()) {
          throw new Error(`ไม่พบรายการ "${scannedCart[i].name}" ในระบบ`);
        }
        const currentStock = Number(snap.data().stockQty) || 0;
        if (currentStock < scannedCart[i].qty) {
          throw new Error(`"${scannedCart[i].name}" คงเหลือไม่เพียงพอ (เหลือ ${currentStock} ${scannedCart[i].unit})`);
        }
      });

      itemSnaps.forEach((snap, i) => {
        const currentStock = Number(snap.data().stockQty) || 0;
        transaction.update(itemRefs[i], {
          stockQty: currentStock - scannedCart[i].qty,
          updatedAt: serverTimestamp()
        });
      });

      const newReqRef = doc(collection(db, "asset_requisitions"));
      transaction.set(newReqRef, {
        reqCode,
        requester,
        requesterUid: currentUserUid || '',
        department,
        items: scannedCart.map(c => ({
          itemId: c.itemId,
          barcode: c.barcode,
          name: c.name,
          qty: c.qty,
          unit: c.unit
        })),
        createdAt: serverTimestamp()
      });
    });

    await closeBarcodeScannerModal();
    await showSystemDialog({
      title: 'เบิกครุภัณฑ์เรียบร้อยแล้ว',
      message: `บันทึกการเบิกและตัดยอดคลังสำเร็จ!\nเลขที่ใบเบิก: ${reqCode}`,
      type: 'success'
    });
  } catch (err) {
    console.error("Withdraw transaction error:", err);
    await showSystemDialog({
      title: 'ไม่สามารถทำรายการเบิกได้',
      message: err.message,
      type: 'danger'
    });
  } finally {
    if (btn) btn.disabled = false;
  }
}

// -------------------------------------------------------------
// 9. Add / Edit Inventory Modal + Integrated Barcode Scanner
// -------------------------------------------------------------
function checkExistingBarcodeInAddModal(code) {
  const clean = String(code || '').trim().toUpperCase();
  const noticeBox = document.getElementById('existingBarcodeNotice');
  const noticeText = document.getElementById('existingBarcodeText');
  if (!noticeBox || !noticeText) return;

  if (!clean) {
    noticeBox.style.display = 'none';
    matchedExistingItemForAdd = null;
    return;
  }

  const found = inventoryItems.find(it => String(it.barcode || '').trim().toUpperCase() === clean && it.id !== editingInventoryId);
  if (found) {
    matchedExistingItemForAdd = found;
    noticeText.innerHTML = `<i class="fa-solid fa-circle-info"></i> พบรหัส <strong>${escapeHtml(found.barcode)}</strong> (${escapeHtml(found.name)}) ในคลังแล้ว คงเหลือ ${found.stockQty} ${escapeHtml(found.unit || 'ชิ้น')}`;
    noticeBox.style.display = 'flex';
  } else {
    matchedExistingItemForAdd = null;
    noticeBox.style.display = 'none';
  }
}

async function openAddOrEditItemModal(item = null) {
  if (await blockIfImpersonating(item ? 'แก้ไขรายการครุภัณฑ์' : 'เพิ่มครุภัณฑ์เข้าคลัง')) return;
  if (!canManageInventory()) {
    await showSystemDialog({
      title: 'ไม่มีสิทธิ์จัดการคลัง',
      message: 'คุณไม่มีสิทธิ์เพิ่มหรือแก้ไขรายการในคลังครุภัณฑ์',
      type: 'warning'
    });
    return;
  }

  editingInventoryId = item ? item.id : null;
  matchedExistingItemForAdd = null;
  stockInputManuallyEdited = Boolean(item);

  document.getElementById('existingBarcodeNotice').style.display = 'none';
  document.getElementById('addModalCameraSection').style.display = 'none';

  document.getElementById('itemModalTitle').innerHTML = item
    ? `<i class="fa-solid fa-pen"></i> แก้ไขข้อมูลครุภัณฑ์ในคลัง`
    : `<i class="fa-solid fa-box"></i> เพิ่มครุภัณฑ์เข้าคลัง`;

  document.getElementById('itemBarcodeInput').value = item ? item.barcode : `AST-${Math.floor(10000 + Math.random() * 90000)}`;
  document.getElementById('itemNameInput').value = item ? item.name : '';
  document.getElementById('itemCategoryInput').value = item ? (item.category || '') : '';
  document.getElementById('itemUnitInput').value = item ? (item.unit || 'เครื่อง') : 'เครื่อง';
  document.getElementById('itemTotalQtyInput').value = item ? (item.totalQty ?? 1) : 1;
  document.getElementById('itemStockQtyInput').value = item ? (item.stockQty ?? 1) : 1;
  document.getElementById('itemLocationInput').value = item ? (item.location || '') : '';

  document.getElementById('inventoryItemModal').style.display = 'flex';
}

async function closeAddOrEditItemModal() {
  await stopAllCameras();
  document.getElementById('addModalCameraSection').style.display = 'none';
  document.getElementById('inventoryItemModal').style.display = 'none';
}

async function startAddModalBarcodeScanner(preferredCamId = null) {
  const camSection = document.getElementById('addModalCameraSection');
  camSection.style.display = 'flex';
  lastScannedCode = '';

  await startCameraInElement({
    elementId: 'addModalQrReaderBox',
    dropdownId: 'addCameraSelectDropdown',
    statusId: 'addScannerStatusMsg',
    preferredCameraId: preferredCamId,
    onDecoded: async (decodedText) => {
      const scanned = String(decodedText || '').trim().toUpperCase();
      if (!scanned) return;

      playScanBeep();
      const barcodeInput = document.getElementById('itemBarcodeInput');
      if (barcodeInput) {
        barcodeInput.value = scanned;
        barcodeInput.style.borderColor = '#48bb78';
        setTimeout(() => { barcodeInput.style.borderColor = ''; }, 1500);
      }

      const statusEl = document.getElementById('addScannerStatusMsg');
      if (statusEl) {
        statusEl.style.color = '#38a169';
        statusEl.textContent = `✅ สแกนได้รหัส: ${scanned}`;
      }

      checkExistingBarcodeInAddModal(scanned);
      await stopAllCameras();
      camSection.style.display = 'none';
      document.getElementById('itemNameInput')?.focus();
    }
  });
}

async function saveInventoryItem() {
  if (await blockIfImpersonating('บันทึกข้อมูลครุภัณฑ์เข้าคลัง')) return;
  if (!canManageInventory()) return;

  const barcode = (document.getElementById('itemBarcodeInput')?.value || '').trim().toUpperCase();
  const name = (document.getElementById('itemNameInput')?.value || '').trim();
  const category = (document.getElementById('itemCategoryInput')?.value || '').trim();
  const unit = (document.getElementById('itemUnitInput')?.value || 'เครื่อง').trim();
  const totalQty = parseInt(document.getElementById('itemTotalQtyInput')?.value || '0', 10) || 0;
  const stockQty = parseInt(document.getElementById('itemStockQtyInput')?.value || '0', 10) || 0;
  const location = (document.getElementById('itemLocationInput')?.value || '').trim();

  if (!barcode || !name) {
    await showSystemDialog({
      title: 'ข้อมูลไม่ครบถ้วน',
      message: 'กรุณาระบุรหัสบาร์โค้ดและชื่อครุภัณฑ์ครับ',
      type: 'warning'
    });
    return;
  }

  const duplicate = inventoryItems.find(it => String(it.barcode || '').toUpperCase() === barcode && it.id !== editingInventoryId);
  if (duplicate) {
    await showSystemDialog({
      title: 'รหัสบาร์โค้ดซ้ำในระบบ',
      message: `รหัสบาร์โค้ด "${barcode}" ซ้ำกับรายการ "${duplicate.name}" ในระบบ`,
      type: 'warning'
    });
    return;
  }

  const saveBtn = document.getElementById('saveInventoryItemBtn');
  if (saveBtn) saveBtn.disabled = true;

  try {
    const payload = {
      barcode,
      name,
      category,
      unit,
      totalQty,
      stockQty,
      location,
      updatedAt: serverTimestamp()
    };

    const isEditing = Boolean(editingInventoryId);
    if (isEditing) {
      await updateDoc(doc(db, "asset_inventory", editingInventoryId), payload);
    } else {
      await addDoc(collection(db, "asset_inventory"), {
        ...payload,
        createdAt: serverTimestamp()
      });
    }

    await closeAddOrEditItemModal();
    await showSystemDialog({
      title: isEditing ? 'อัปเดตข้อมูลสำเร็จ' : 'เพิ่มครุภัณฑ์เข้าคลังสำเร็จ',
      message: `บันทึกข้อมูล "${name}" (${barcode}) เรียบร้อยแล้ว`,
      type: 'success'
    });
  } catch (err) {
    console.error("Save inventory error:", err);
    await showSystemDialog({
      title: 'เกิดข้อผิดพลาด',
      message: 'เกิดข้อผิดพลาดในการบันทึกข้อมูลคลัง: ' + err.message,
      type: 'danger'
    });
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

function openPrintBarcodeLabel(itemId) {
  const item = inventoryItems.find(it => it.id === itemId);
  if (!item) return;

  const schoolTitle = escapeHtml(SCHOOL_INFO?.name || 'วิทยาลัยเทคโนโลยีพณิชยการอยุธยา');

  document.getElementById('printModalTitle').innerHTML = `<i class="fa-solid fa-barcode"></i> พิมพ์ป้ายบาร์โค้ดติดครุภัณฑ์`;
  document.getElementById('printableArea').innerHTML = `
    <div style="border: 2px dashed #333; padding: 18px; max-width: 360px; margin: 0 auto; text-align: center; border-radius: 10px;">
      <div style="font-size: 0.85rem; font-weight: 700;">${schoolTitle}</div>
      <div style="font-size: 0.95rem; font-weight: 600; margin: 4px 0;">${escapeHtml(item.name)}</div>
      <svg id="generatedBarcodeSvg"></svg>
      <div style="font-size: 0.78rem; color: #444; margin-top: 4px;">งานพัสดุและงานวิทยบริการฯ</div>
    </div>
  `;

  document.getElementById('printModal').style.display = 'flex';
  if (window.JsBarcode) {
    window.JsBarcode("#generatedBarcodeSvg", item.barcode, {
      format: "CODE128",
      width: 2,
      height: 55,
      displayValue: true,
      fontSize: 15
    });
  }
}

function openPrintRequisitionSlip(reqId) {
  const req = allRequisitions.find(r => r.id === reqId);
  if (!req) return;

  const schoolTitle = escapeHtml(SCHOOL_INFO?.name || 'วิทยาลัยเทคโนโลยีพณิชยการอยุธยา');

  document.getElementById('printModalTitle').innerHTML = `<i class="fa-solid fa-print"></i> พิมพ์ใบเบิกครุภัณฑ์`;
  const rowsHtml = (req.items || []).map((it, idx) => `
    <tr>
      <td style="border: 1px solid #333; padding: 6px; text-align: center;">${idx + 1}</td>
      <td style="border: 1px solid #333; padding: 6px; text-align: center;">${escapeHtml(it.barcode || '-')}</td>
      <td style="border: 1px solid #333; padding: 6px;">${escapeHtml(it.name)}</td>
      <td style="border: 1px solid #333; padding: 6px; text-align: center;">${it.qty} ${escapeHtml(it.unit || 'ชิ้น')}</td>
    </tr>
  `).join('');

  document.getElementById('printableArea').innerHTML = `
    <div style="text-align: center; margin-bottom: 12px;">
      <div style="font-size: 1.15rem; font-weight: 700;">${schoolTitle}</div>
      <div style="font-size: 1rem; font-weight: 600;">ใบเบิกครุภัณฑ์ (งานพัสดุและงานวิทยบริการฯ)</div>
    </div>
    <div style="display: flex; justify-content: space-between; font-size: 0.88rem; margin-bottom: 10px;">
      <div><strong>เลขที่ใบเบิก:</strong> ${escapeHtml(req.reqCode)}</div>
      <div><strong>วันเวลาที่เบิก:</strong> ${formatThaiTimestamp(req.createdAt)}</div>
    </div>
    <div style="border: 1px solid #888; padding: 10px; border-radius: 6px; font-size: 0.88rem; margin-bottom: 14px;">
      <div><strong>ผู้ขอเบิกครุภัณฑ์:</strong> ${escapeHtml(req.requester)}</div>
      <div><strong>แผนก / ห้องเรียนที่นำไปใช้งาน:</strong> ${escapeHtml(req.department || '-')}</div>
    </div>
    <table style="width: 100%; border-collapse: collapse; font-size: 0.86rem; margin-bottom: 24px;">
      <thead>
        <tr style="background: #f1f5f9;">
          <th style="border: 1px solid #333; padding: 6px; width: 50px;">ลำดับ</th>
          <th style="border: 1px solid #333; padding: 6px; width: 140px;">รหัสบาร์โค้ด</th>
          <th style="border: 1px solid #333; padding: 6px;">รายการครุภัณฑ์</th>
          <th style="border: 1px solid #333; padding: 6px; width: 100px;">จำนวน</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 24px; text-align: center; font-size: 0.84rem; margin-top: 28px;">
      <div>
        <div>ลงชื่อ......................................................ผู้ขอเบิก</div>
        <div style="margin-top: 4px;">(${escapeHtml(req.requester)})</div>
      </div>
      <div>
        <div>ลงชื่อ......................................................เจ้าหน้าที่พัสดุ</div>
        <div style="margin-top: 4px;">(......................................................)</div>
      </div>
    </div>
  `;
  document.getElementById('printModal').style.display = 'flex';
}

// -------------------------------------------------------------
// 10. Admin Permissions Manager (ซิงก์ร่วมกับ permissions.canManageAssets)
// -------------------------------------------------------------
async function loadSystemUsersForPermissions() {
  const listBox = document.getElementById('systemUsersPermList');
  if (!listBox) return;

  try {
    const snap = await getDocs(collection(db, "users"));
    allSystemUsers = [];
    snap.forEach(d => {
      const data = d.data();
      if (data.role !== 'admin') {
        allSystemUsers.push({
          uid: d.id,
          name: data.name || data.displayName || data.email || d.id,
          canManageAssets: data.permissions?.canManageAssets === true
        });
      }
    });
  } catch (err) {
    console.warn("Load users error:", err);
  }

  const userRows = allSystemUsers.map(u => {
    const isGranted = u.canManageAssets || authorizedUids.includes(u.uid) || authorizedNames.includes(u.name);
    return `
      <div style="background: ${isGranted ? 'rgba(56,161,105,0.14)' : 'var(--modal-list-bg)'}; border: 1px solid ${isGranted ? 'rgba(56,161,105,0.45)' : 'var(--modal-border)'}; border-radius: 10px; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center;">
        <span style="font-size: 0.88rem; color: var(--modal-text); font-weight: 500;">${escapeHtml(u.name)}</span>
        <button type="button" data-toggle-perm-uid="${u.uid}" data-toggle-perm-name="${escapeHtml(u.name)}" data-currently-granted="${isGranted ? 'true' : 'false'}" class="btn ${isGranted ? 'btn-success' : 'btn-outline'}" style="padding: 4px 10px; font-size: 0.78rem;">
          ${isGranted ? '<i class="fa-solid fa-check"></i> มีสิทธิ์จัดการคลัง' : '+ ให้สิทธิ์จัดการคลัง'}
        </button>
      </div>
    `;
  }).join('');

  const extraNames = authorizedNames.filter(n => !allSystemUsers.some(u => u.name === n));
  const extraRows = extraNames.map(name => `
    <div style="background: rgba(56,161,105,0.14); border: 1px solid rgba(56,161,105,0.45); border-radius: 10px; padding: 8px 12px; display: flex; justify-content: space-between; align-items: center;">
      <span style="font-size: 0.88rem; color: #38a169; font-weight: 500;">${escapeHtml(name)}</span>
      <button type="button" data-remove-perm-name="${escapeHtml(name)}" class="btn btn-danger" style="padding: 4px 10px; font-size: 0.78rem;">ถอนสิทธิ์</button>
    </div>
  `).join('');

  listBox.innerHTML = (userRows + extraRows) || `<div style="text-align: center; color: var(--textarea-read); font-size: 0.84rem;">ไม่พบรายชื่อสมาชิกในระบบ สามารถพิมพ์ชื่อด้านล่างเพื่อเพิ่มสิทธิ์ได้</div>`;
}

// -------------------------------------------------------------
// 11. Real-time Firestore Listeners
// -------------------------------------------------------------
function listenRealtimeAll() {
  onSnapshot(collection(db, "services"), (snap) => {
    const matchedIds = [];
    snap.forEach(d => {
      const data = d.data();
      const searchStr = `${d.id} ${data.title || ''} ${data.url || ''}`.toLowerCase();
      if (['asset', 'inventory', 'requisition', 'ครุภัณฑ์', 'พัสดุ', 'เบิก'].some(kw => searchStr.includes(kw))) {
        matchedIds.push(d.id);
      }
    });
    assetServiceIds = matchedIds;
    updateRoleAndUI();
  }, (err) => {
    console.warn("Services listener warning:", err);
  });

  onSnapshot(doc(db, "settings", "asset_inventory_permissions"), (docSnap) => {
    if (docSnap.exists()) {
      const data = docSnap.data();
      authorizedUids = data.authorizedUids || [];
      authorizedNames = data.authorizedNames || [];
    } else {
      authorizedUids = [];
      authorizedNames = [];
    }
    updateRoleAndUI();
    loadSystemUsersForPermissions();
  }, (err) => {
    console.warn("Permissions listener warning:", err);
  });

  onSnapshot(collection(db, "asset_inventory"), (snap) => {
    showFirestoreAlert('');
    inventoryItems = [];
    snap.forEach(d => {
      const raw = d.data();
      inventoryItems.push({
        ...raw,
        id: d.id,
        barcode: String(raw.barcode || raw.assetCode || raw.code || d.id),
        name: String(raw.name || raw.itemName || raw.title || '(ไม่ระบุชื่อครุภัณฑ์)'),
        category: String(raw.category || raw.type || ''),
        unit: String(raw.unit || 'ชิ้น'),
        totalQty: Number(raw.totalQty ?? raw.qty ?? raw.stockQty ?? 0),
        stockQty: Number(raw.stockQty ?? raw.qty ?? raw.totalQty ?? 0),
        location: String(raw.location || raw.room || '')
      });
    });

    inventoryItems.sort((a, b) => a.barcode.localeCompare(b.barcode, 'th'));

    if (hasInventoryManageAccess() || canViewInventory()) {
      renderBackofficeData();
    }
  }, (err) => {
    console.error("Listen asset_inventory error:", err);
    showFirestoreAlert(`ไม่สามารถดึงข้อมูลคลังครุภัณฑ์ได้: ${err.message}`);
  });

  onSnapshot(collection(db, "asset_requisitions"), (snap) => {
    allRequisitions = [];
    snap.forEach(d => {
      allRequisitions.push({ id: d.id, ...d.data() });
    });

    allRequisitions.sort((a, b) => getMillisFromTimestamp(b.createdAt) - getMillisFromTimestamp(a.createdAt));

    if (hasInventoryManageAccess() || canViewInventory()) {
      renderBackofficeData();
    } else {
      renderMyOwnLogs();
    }
  }, (err) => {
    console.error("Listen asset_requisitions error:", err);
    showFirestoreAlert(`ไม่สามารถดึงประวัติการเบิกได้: ${err.message}`);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  if (SCHOOL_INFO?.name) {
    const schoolNameDisplay = document.getElementById('schoolNameDisplay');
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
    }
  }

  // เกราะป้องกันชั้นที่สอง: หากเปิดหน้าต่างตั้งค่าในโหมดดูอย่างเดียว ให้สั่งปิดทันที
  const settingsModalEl = document.getElementById('settingsModal');
  if (settingsModalEl) {
    const settingsObserver = new MutationObserver(() => {
      if (isImpersonationActive() && settingsModalEl.style.display && settingsModalEl.style.display !== 'none') {
        settingsModalEl.style.display = 'none';
      }
    });
    settingsObserver.observe(settingsModalEl, { attributes: true, attributeFilter: ['style', 'class'] });
  }

  updateRoleAndUI();
  listenRealtimeAll();

  // Auth & Logout
  document.getElementById('loginTriggerBtn')?.addEventListener('click', async (e) => {
    if (localStorage.getItem('isInspectorLoggedIn') === 'true') {
      e.preventDefault();
      await handleLogoutFromPage();
    }
  });

  onAuthStateChanged(auth, async (user) => {
    // รอให้ Firebase Auth โหลดสถานะจาก IndexedDB เสร็จก่อน ไม่ชิงล้างสถานะตอนเปิดพรีวิวในแท็บใหม่
    if (!isReqAuthReadyChecked && typeof auth.authStateReady === 'function') {
      isReqAuthReadyChecked = true;
      try {
        await auth.authStateReady();
        user = auth.currentUser || user;
      } catch (e) {
        console.warn("authStateReady warning:", e);
      }
    }

    if (reqAuthGraceTimer) {
      clearTimeout(reqAuthGraceTimer);
      reqAuthGraceTimer = null;
    }

    if (unsubscribeUserDoc) {
      unsubscribeUserDoc();
      unsubscribeUserDoc = null;
    }

    const impersonating = isImpersonationActive();

    if (user || impersonating) {
      const targetDocUid = impersonating
        ? (localStorage.getItem('impersonatedUserId') || user?.uid)
        : user.uid;

      if (!targetDocUid) {
        await updateRoleAndUI();
        return;
      }

      currentUserUid = targetDocUid;

      unsubscribeUserDoc = onSnapshot(doc(db, "users", targetDocUid), async (docSnap) => {
        if (!docSnap.exists()) return;
        const userData = docSnap.data();

        if (!impersonating && userData.isSuspended === true) {
          if (isHandlingSuspension) return;
          isHandlingSuspension = true;
          const reason = userData.suspendReason || 'บัญชีของคุณถูกระงับการใช้งานชั่วคราวโดยผู้ดูแลระบบ';
          await showSystemDialog({
            title: 'บัญชีถูกระงับการใช้งานชั่วคราว',
            message: `เหตุผล: ${reason}`,
            type: 'danger'
          });
          try { await signOut(auth); } catch (_) {}
          localStorage.setItem('isInspectorLoggedIn', 'false');
          localStorage.setItem('userRole', 'guest');
          localStorage.setItem('isApproved', 'false');
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('userPermissions');
          localStorage.removeItem('allowedServices');
          window.location.href = 'login.html';
          return;
        }

        const isApprovedBool = userData.isApproved === true || userData.role === 'admin';
        localStorage.setItem('isInspectorLoggedIn', 'true');
        localStorage.setItem('inspectorName', userData.name || 'ผู้ตรวจสอบ');
        localStorage.setItem('userRole', userData.role || 'inspector');
        localStorage.setItem('isApproved', isApprovedBool ? 'true' : 'false');

        if (userData.permissions && typeof userData.permissions === 'object') {
          localStorage.setItem('userPermissions', JSON.stringify(userData.permissions));
        } else {
          localStorage.removeItem('userPermissions');
        }

        if (Array.isArray(userData.allowedServices)) {
          localStorage.setItem('allowedServices', JSON.stringify(userData.allowedServices));
        } else {
          localStorage.removeItem('allowedServices');
        }

        await updateRoleAndUI();
      });
    } else {
      // กรณีเปิดแท็บใหม่และยังมีเซสชันเดิมใน localStorage ให้รอดูจังหวะซิงก์สั้นๆ ก่อนเคลียร์
      if (localStorage.getItem('isInspectorLoggedIn') === 'true') {
        reqAuthGraceTimer = setTimeout(async () => {
          if (!auth.currentUser && !isImpersonationActive()) {
            localStorage.setItem('isInspectorLoggedIn', 'false');
            localStorage.setItem('userRole', 'guest');
            localStorage.setItem('isApproved', 'false');
            localStorage.removeItem('inspectorName');
            localStorage.removeItem('username');
            localStorage.removeItem('assignedRooms');
            localStorage.removeItem('userPermissions');
            localStorage.removeItem('allowedServices');
            localStorage.removeItem('isImpersonating');
            localStorage.removeItem('impersonatedUserId');
            localStorage.removeItem('adminBackupSession');
            currentUserUid = '';
            await updateRoleAndUI();
          }
        }, 3000);
        return;
      }

      currentUserUid = '';
      await updateRoleAndUI();
    }
  });

  // Back-office Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const targetTab = btn.getAttribute('data-tab');
      ['inventoryTab', 'logsBySlipTab', 'logsByPersonTab'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = id === targetTab ? 'flex' : 'none';
      });
    });
  });

  // Search Inputs
  document.getElementById('searchInventoryInput')?.addEventListener('input', renderBackofficeData);
  document.getElementById('searchLogsInput')?.addEventListener('input', renderBackofficeData);

  // Withdraw Scanner Modal Controls
  document.getElementById('openScannerModalBtn')?.addEventListener('click', openBarcodeScannerModal);
  document.getElementById('memberHeroScanBtn')?.addEventListener('click', openBarcodeScannerModal);
  document.getElementById('closeScannerModalX')?.addEventListener('click', closeBarcodeScannerModal);
  document.getElementById('cancelScannerModalBtn')?.addEventListener('click', closeBarcodeScannerModal);

  document.getElementById('reconnectCameraBtn')?.addEventListener('click', async () => {
    const selectedCamId = document.getElementById('cameraSelectDropdown')?.value || null;
    await startCameraInElement({
      elementId: 'qrReaderBox',
      dropdownId: 'cameraSelectDropdown',
      statusId: 'scannerStatusMsg',
      preferredCameraId: selectedCamId,
      onDecoded: (code) => addBarcodeToCart(code)
    });
  });

  document.getElementById('cameraSelectDropdown')?.addEventListener('change', async (e) => {
    if (e.target.value) {
      await startCameraInElement({
        elementId: 'qrReaderBox',
        dropdownId: 'cameraSelectDropdown',
        statusId: 'scannerStatusMsg',
        preferredCameraId: e.target.value,
        onDecoded: (code) => addBarcodeToCart(code)
      });
    }
  });

  document.getElementById('stopCameraBtn')?.addEventListener('click', async () => {
    await stopAllCameras();
    const statusMsg = document.getElementById('scannerStatusMsg');
    if (statusMsg) {
      statusMsg.style.color = 'var(--textarea-read)';
      statusMsg.textContent = '⏸️ ปิดกล้องชั่วคราวแล้ว กดปุ่ม "เปิด / สลับกล้อง" เพื่อสแกนต่อ';
    }
  });

  document.getElementById('manualBarcodeInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addBarcodeToCart(e.target.value);
      e.target.value = '';
    }
  });
  document.getElementById('lookupBarcodeBtn')?.addEventListener('click', () => {
    const input = document.getElementById('manualBarcodeInput');
    if (input) {
      addBarcodeToCart(input.value);
      input.value = '';
      input.focus();
    }
  });

  document.getElementById('scannedCartList')?.addEventListener('input', (e) => {
    const idxAttr = e.target.getAttribute('data-cart-qty-idx');
    if (idxAttr !== null) {
      const idx = parseInt(idxAttr, 10);
      const val = Math.max(1, Math.min(scannedCart[idx].maxStock, parseInt(e.target.value, 10) || 1));
      scannedCart[idx].qty = val;
      e.target.value = val;
    }
  });
  document.getElementById('scannedCartList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-remove-cart-idx]');
    if (btn) {
      scannedCart.splice(parseInt(btn.getAttribute('data-remove-cart-idx'), 10), 1);
      renderScannedCart();
    }
  });
  document.getElementById('confirmBarcodeWithdrawBtn')?.addEventListener('click', confirmBarcodeWithdrawal);

  // Add / Edit Inventory Modal Controls + Inline Barcode Scanner
  document.getElementById('openAddItemModalBtn')?.addEventListener('click', () => openAddOrEditItemModal(null));
  document.getElementById('closeItemModalX')?.addEventListener('click', closeAddOrEditItemModal);
  document.getElementById('cancelItemModalBtn')?.addEventListener('click', closeAddOrEditItemModal);

  document.getElementById('generateBarcodeCodeBtn')?.addEventListener('click', () => {
    const code = `AST-${Math.floor(10000 + Math.random() * 90000)}`;
    document.getElementById('itemBarcodeInput').value = code;
    checkExistingBarcodeInAddModal(code);
  });

  document.getElementById('itemBarcodeInput')?.addEventListener('input', (e) => {
    checkExistingBarcodeInAddModal(e.target.value);
  });

  document.getElementById('toggleAddBarcodeScanBtn')?.addEventListener('click', async () => {
    const camSection = document.getElementById('addModalCameraSection');
    if (camSection.style.display === 'flex' && activeQrElementId === 'addModalQrReaderBox') {
      await stopAllCameras();
      camSection.style.display = 'none';
    } else {
      await startAddModalBarcodeScanner();
    }
  });

  document.getElementById('addCameraSelectDropdown')?.addEventListener('change', async (e) => {
    if (e.target.value) {
      await startAddModalBarcodeScanner(e.target.value);
    }
  });

  document.getElementById('closeAddCameraBtn')?.addEventListener('click', async () => {
    await stopAllCameras();
    document.getElementById('addModalCameraSection').style.display = 'none';
  });

  document.getElementById('switchToRestockExistingBtn')?.addEventListener('click', () => {
    if (matchedExistingItemForAdd) {
      openAddOrEditItemModal(matchedExistingItemForAdd);
    }
  });

  document.getElementById('itemTotalQtyInput')?.addEventListener('input', (e) => {
    if (!editingInventoryId && !stockInputManuallyEdited) {
      document.getElementById('itemStockQtyInput').value = e.target.value;
    }
  });
  document.getElementById('itemStockQtyInput')?.addEventListener('input', () => {
    stockInputManuallyEdited = true;
  });

  document.getElementById('saveInventoryItemBtn')?.addEventListener('click', saveInventoryItem);

  // Inventory Table Row Actions
  document.getElementById('inventoryTableBody')?.addEventListener('click', async (e) => {
    const bcBtn = e.target.closest('button[data-barcode-print-id]');
    if (bcBtn) {
      openPrintBarcodeLabel(bcBtn.getAttribute('data-barcode-print-id'));
      return;
    }

    const restockBtn = e.target.closest('button[data-restock-id]');
    if (restockBtn) {
      if (await blockIfImpersonating('เติมสต็อกครุภัณฑ์')) return;
      if (!canManageInventory()) return;
      const id = restockBtn.getAttribute('data-restock-id');
      const item = inventoryItems.find(it => it.id === id);
      if (!item) return;

      const addNumStr = await showSystemDialog({
        title: `เติมสต็อก "${item.name}"`,
        message: `ปัจจุบันคงเหลือ ${item.stockQty} ${item.unit}\nระบุจำนวนที่ต้องการเพิ่มเข้าคลัง:`,
        type: 'restock',
        isPrompt: true,
        defaultValue: '1',
        promptType: 'number',
        confirmText: 'เติมสต็อก'
      });
      if (addNumStr === null) return;

      const addNum = parseInt(addNumStr || '0', 10);
      if (addNum > 0) {
        await updateDoc(doc(db, "asset_inventory", id), {
          totalQty: (Number(item.totalQty) || 0) + addNum,
          stockQty: (Number(item.stockQty) || 0) + addNum,
          updatedAt: serverTimestamp()
        });
        await showSystemDialog({
          title: 'เติมสต็อกเรียบร้อยแล้ว',
          message: `เพิ่ม "${item.name}" จำนวน ${addNum} ${item.unit} เข้าคลังสำเร็จ`,
          type: 'success'
        });
      } else {
        await showSystemDialog({
          title: 'จำนวนไม่ถูกต้อง',
          message: 'กรุณาระบุจำนวนที่ต้องการเพิ่มมากกว่า 0 ครับ',
          type: 'warning'
        });
      }
      return;
    }

    const editBtn = e.target.closest('button[data-edit-item-id]');
    if (editBtn) {
      if (await blockIfImpersonating('แก้ไขข้อมูลครุภัณฑ์')) return;
      if (!canManageInventory()) return;
      const item = inventoryItems.find(it => it.id === editBtn.getAttribute('data-edit-item-id'));
      if (item) await openAddOrEditItemModal(item);
      return;
    }

    const delBtn = e.target.closest('button[data-del-item-id]');
    if (delBtn) {
      if (await blockIfImpersonating('ลบรายการครุภัณฑ์')) return;
      if (!canManageInventory()) return;
      const id = delBtn.getAttribute('data-del-item-id');
      const targetItem = inventoryItems.find(it => it.id === id);
      const isConfirmed = await showSystemDialog({
        title: 'ยืนยันการลบครุภัณฑ์',
        message: `ต้องการลบรายการ "${targetItem?.name || id}" ออกจากคลังใช่หรือไม่?`,
        type: 'danger',
        isConfirm: true,
        confirmText: 'ลบรายการ'
      });
      if (isConfirmed) {
        await deleteDoc(doc(db, "asset_inventory", id));
      }
    }
  });

  // Logs Print & Cancel/Restore Stock Actions
  document.addEventListener('click', async (e) => {
    const printSlipBtn = e.target.closest('button[data-print-slip-id]');
    if (printSlipBtn) {
      openPrintRequisitionSlip(printSlipBtn.getAttribute('data-print-slip-id'));
      return;
    }

    const restoreBtn = e.target.closest('button[data-cancel-restore-id]');
    if (restoreBtn) {
      if (await blockIfImpersonating('ยกเลิกใบเบิกและคืนสต็อก')) return;
      if (!canManageInventory()) return;
      const reqId = restoreBtn.getAttribute('data-cancel-restore-id');
      const req = allRequisitions.find(r => r.id === reqId);
      if (!req) return;

      const isConfirmed = await showSystemDialog({
        title: 'ยืนยันยกเลิกใบเบิก & คืนสต็อก',
        message: `ยืนยันยกเลิกใบเบิก "${req.reqCode}" และคืนยอดครุภัณฑ์กลับเข้าคลังใช่หรือไม่?`,
        type: 'danger',
        isConfirm: true,
        confirmText: 'ยกเลิก & คืนสต็อก'
      });

      if (isConfirmed) {
        try {
          await runTransaction(db, async (transaction) => {
            const items = req.items || [];
            const refs = items.map(it => doc(db, "asset_inventory", it.itemId));
            const snaps = await Promise.all(refs.map(ref => transaction.get(ref)));
            snaps.forEach((snap, idx) => {
              if (snap.exists()) {
                const cur = Number(snap.data().stockQty) || 0;
                transaction.update(refs[idx], { stockQty: cur + (Number(items[idx].qty) || 0) });
              }
            });
            transaction.delete(doc(db, "asset_requisitions", reqId));
          });
          await showSystemDialog({
            title: 'คืนสต็อกเรียบร้อยแล้ว',
            message: `ยกเลิกใบเบิก "${req.reqCode}" และคืนยอดเข้าคลังสำเร็จ`,
            type: 'success'
          });
        } catch (err) {
          await showSystemDialog({
            title: 'เกิดข้อผิดพลาด',
            message: err.message,
            type: 'danger'
          });
        }
      }
    }
  });

  // Permissions Modal (Admin Only)
  document.getElementById('openPermissionsModalBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('กำหนดสิทธิ์ผู้ดูแลคลัง')) return;
    loadSystemUsersForPermissions();
    document.getElementById('permissionsModal').style.display = 'flex';
  });
  document.getElementById('closePermModalX')?.addEventListener('click', () => { document.getElementById('permissionsModal').style.display = 'none'; });
  document.getElementById('closePermModalBtn')?.addEventListener('click', () => { document.getElementById('permissionsModal').style.display = 'none'; });

  document.getElementById('systemUsersPermList')?.addEventListener('click', async (e) => {
    if (await blockIfImpersonating('แก้ไขสิทธิ์ผู้ดูแลคลัง')) return;
    if (!isAdminUser()) return;
    const toggleBtn = e.target.closest('button[data-toggle-perm-uid]');
    if (toggleBtn) {
      const uid = toggleBtn.getAttribute('data-toggle-perm-uid');
      const name = toggleBtn.getAttribute('data-toggle-perm-name');
      const currentlyGranted = toggleBtn.getAttribute('data-currently-granted') === 'true';
      const nextState = !currentlyGranted;

      const nextUids = nextState ? [...new Set([...authorizedUids, uid])] : authorizedUids.filter(id => id !== uid);
      const nextNames = nextState ? [...new Set([...authorizedNames, name])] : authorizedNames.filter(n => n !== name);

      await Promise.all([
        setDoc(doc(db, "settings", "asset_inventory_permissions"), {
          authorizedUids: nextUids,
          authorizedNames: nextNames
        }, { merge: true }),
        updateDoc(doc(db, "users", uid), {
          "permissions.canManageAssets": nextState,
          "permissions.canViewAssets": true
        }).catch(() => {})
      ]);
      await loadSystemUsersForPermissions();
      return;
    }

    const remNameBtn = e.target.closest('button[data-remove-perm-name]');
    if (remNameBtn) {
      const name = remNameBtn.getAttribute('data-remove-perm-name');
      await setDoc(doc(db, "settings", "asset_inventory_permissions"), {
        authorizedNames: authorizedNames.filter(n => n !== name)
      }, { merge: true });
      await loadSystemUsersForPermissions();
    }
  });

  document.getElementById('addManualPermNameBtn')?.addEventListener('click', async () => {
    if (await blockIfImpersonating('เพิ่มสิทธิ์ผู้ดูแลคลัง')) return;
    if (!isAdminUser()) return;
    const input = document.getElementById('manualPermNameInput');
    const name = (input?.value || '').trim();
    if (!name) return;
    await setDoc(doc(db, "settings", "asset_inventory_permissions"), {
      authorizedNames: [...new Set([...authorizedNames, name])]
    }, { merge: true });
    input.value = '';
    await loadSystemUsersForPermissions();
  });

  // Print Modal Close
  document.getElementById('closePrintModalX')?.addEventListener('click', () => { document.getElementById('printModal').style.display = 'none'; });
  document.getElementById('closePrintModalBtn')?.addEventListener('click', () => { document.getElementById('printModal').style.display = 'none'; });

  // Export CSV (Back-office / View)
  document.getElementById('exportAllCsvBtn')?.addEventListener('click', () => {
    if (!hasInventoryManageAccess() && !canViewInventory()) return;
    let csv = `\uFEFFเลขที่ใบเบิก,วันเวลาที่เบิก,ผู้ขอเบิก,แผนก/ห้อง,รหัสบาร์โค้ด,รายการครุภัณฑ์,จำนวน,หน่วยนับ\n`;
    allRequisitions.forEach(req => {
      const timeStr = formatThaiTimestamp(req.createdAt);
      (req.items || []).forEach(it => {
        csv += `"${req.reqCode || ''}","${timeStr}","${req.requester || ''}","${req.department || ''}","${it.barcode || ''}","${it.name || ''}","${it.qty || 1}","${it.unit || ''}"\n`;
      });
    });
    const thaiYear = new Date().getFullYear() + 543;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `รายงานคลังและการเบิกครุภัณฑ์_${thaiYear}.csv`;
    link.click();
  });
});