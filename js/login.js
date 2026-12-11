// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  GoogleAuthProvider, 
  signInWithPopup,
  signOut,
  updatePassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { 
  doc, 
  getDoc, 
  setDoc, 
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let pendingGoogleUser = null;
let existingUserToUpdate = null;

// ตัวแปรจัดเก็บรายการห้อง (Array ของตัวเลข/รหัสห้อง)
let registerAssignedRooms = [];
let modalAssignedRooms = [];
let allAvailableRooms = [];

// ============================================================================
// 0. ระบบ Custom Popup Modal (แทน alert() และ confirm() ทั้งหมดในหน้า Login)
// ============================================================================
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ensureLoginPopupStyle() {
  if (document.getElementById('loginCustomPopupStyle')) return;
  const style = document.createElement('style');
  style.id = 'loginCustomPopupStyle';
  style.textContent = `
    .login-custom-popup-overlay {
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
    .login-custom-popup-overlay.active {
      display: flex !important;
    }
    .login-custom-popup-card {
      background: #1a202c;
      color: #f7fafc;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 20px;
      width: 100%;
      max-width: 420px;
      padding: 26px 24px 22px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
      animation: loginPopupBounce 0.22s cubic-bezier(0.16, 1, 0.3, 1);
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    body:not(.dark-mode) .login-custom-popup-card {
      background: #ffffff;
      color: #1e293b;
      border-color: #cbd5e1;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.2);
    }
    @keyframes loginPopupBounce {
      from { opacity: 0; transform: scale(0.9) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    .login-custom-popup-icon {
      width: 60px;
      height: 60px;
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 1.65rem;
      margin-bottom: 14px;
    }
    .login-custom-popup-icon.success {
      background: rgba(49, 151, 149, 0.16);
      color: var(--primary-color, #319795);
      border: 1px solid rgba(49, 151, 149, 0.4);
    }
    .login-custom-popup-icon.warning {
      background: rgba(245, 158, 11, 0.16);
      color: #f59e0b;
      border: 1px solid rgba(245, 158, 11, 0.4);
    }
    .login-custom-popup-icon.danger {
      background: rgba(239, 68, 68, 0.16);
      color: #fc8181;
      border: 1px solid rgba(239, 68, 68, 0.4);
    }
    .login-custom-popup-icon.info {
      background: rgba(56, 189, 248, 0.16);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.4);
    }
    .login-custom-popup-title {
      margin: 0 0 8px;
      font-size: 1.14rem;
      font-weight: 600;
    }
    .login-custom-popup-msg {
      margin: 0 0 20px;
      font-size: 0.92rem;
      color: #a0aec0;
      line-height: 1.55;
      white-space: pre-line;
      word-break: break-word;
    }
    body:not(.dark-mode) .login-custom-popup-msg {
      color: #64748b;
    }
    .login-custom-popup-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      width: 100%;
    }
    .login-popup-btn {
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
    .login-popup-btn.primary {
      background: var(--primary-color, #319795);
      color: #ffffff;
    }
    .login-popup-btn.primary:hover {
      filter: brightness(1.08);
      transform: translateY(-1px);
    }
    .login-popup-btn.danger {
      background: #ef4444;
      color: #ffffff;
    }
    .login-popup-btn.danger:hover {
      background: #dc2626;
      transform: translateY(-1px);
    }
    .login-popup-btn.outline {
      background: rgba(255, 255, 255, 0.06);
      color: inherit;
      border-color: rgba(148, 163, 184, 0.35);
    }
    body:not(.dark-mode) .login-popup-btn.outline {
      background: #f1f5f9;
      border-color: #cbd5e1;
    }
    .login-popup-btn.outline:hover {
      border-color: var(--primary-color, #319795);
    }
  `;
  document.head.appendChild(style);
}

function showLoginPopup({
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

  ensureLoginPopupStyle();
  return new Promise((resolve) => {
    let overlay = document.getElementById("loginCustomPopupOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "loginCustomPopupOverlay";
      overlay.className = "login-custom-popup-overlay";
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
      <div class="login-custom-popup-card" role="dialog" aria-modal="true">
        <div class="login-custom-popup-icon ${escapeHtml(type)}">
          <i class="fa-solid ${iconCls}"></i>
        </div>
        <h3 class="login-custom-popup-title">${escapeHtml(title)}</h3>
        <p class="login-custom-popup-msg">${escapeHtml(message)}</p>
        <div class="login-custom-popup-actions">
          ${
            cancelText
              ? `<button type="button" class="login-popup-btn outline" id="loginPopupCancelBtn">${escapeHtml(cancelText)}</button>`
              : ""
          }
          <button type="button" class="login-popup-btn ${dangerConfirm ? "danger" : "primary"}" id="loginPopupConfirmBtn">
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

    const confirmBtn = document.getElementById("loginPopupConfirmBtn");
    const cancelBtn = document.getElementById("loginPopupCancelBtn");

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
  const cleanMsg = String(message || "").replace(/^(⚠️|✅|❌|ℹ️|📩)\s*/g, "");
  return showLoginPopup({
    title,
    message: cleanMsg,
    type,
    confirmText: "ตกลง"
  });
}

function popupConfirm(message, title = "ยืนยันการดำเนินการ", confirmText = "ยืนยัน", cancelText = "ยกเลิก") {
  const cleanMsg = String(message || "").replace(/^(⚠️|✅|❌|ℹ️|📩)\s*/g, "");
  return showLoginPopup({
    title,
    message: cleanMsg,
    type: "warning",
    confirmText,
    cancelText,
    dangerConfirm: false
  });
}

// รายชื่อโดเมนอีเมลชั่วคราว/อีเมลปลอมที่ห้ามใช้สมัคร
const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com',
  'throwawaymail.com', 'yopmail.com', 'trashmail.com', 'fakeinbox.com',
  'sharklasers.com', 'getnada.com', 'dispostable.com', 'maildrop.cc',
  'temp-mail.org', 'mohmal.com', 'emailondeck.com', 'mintemail.com',
  'example.com', 'example.org', 'example.net', 'test.com', 'invalid.com'
]);

const COMMON_DOMAIN_TYPOS = {
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'yaho.com': 'yahoo.com'
};

/**
 * ตรวจสอบรูปแบบอีเมล บล็อกอีเมลปลอม และตรวจสอบ MX Record ของโดเมน
 */
async function validateRealEmail(email) {
  const cleanEmail = (email || '').trim().toLowerCase();
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

  if (!cleanEmail || !emailRegex.test(cleanEmail)) {
    return { valid: false, message: 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' };
  }

  const domain = cleanEmail.split('@')[1];

  if (COMMON_DOMAIN_TYPOS[domain]) {
    return {
      valid: false,
      message: `คุณพิมพ์ชื่อโดเมนอีเมลผิดหรือไม่? (หมายถึง @${COMMON_DOMAIN_TYPOS[domain]} ใช่ไหมครับ)`
    };
  }

  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
    return {
      valid: false,
      message: 'ไม่อนุญาตให้ใช้อีเมลชั่วคราวหรืออีเมลจำลอง กรุณาใช้อีเมลจริงที่ใช้งานอยู่'
    };
  }

  try {
    const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`);
    if (res.ok) {
      const dnsData = await res.json();
      const hasMxRecord = dnsData.Status === 0 && Array.isArray(dnsData.Answer) && dnsData.Answer.length > 0;
      if (!hasMxRecord) {
        return {
          valid: false,
          message: `ไม่พบผู้ให้บริการอีเมล "@${domain}" ในระบบจริง กรุณาตรวจสอบชื่ออีเมลอีกครั้ง`
        };
      }
    }
  } catch (err) {
    console.warn('DNS MX check skipped due to network:', err);
  }

  return { valid: true, email: cleanEmail };
}

document.addEventListener('DOMContentLoaded', () => {
  const schoolNameDisplay = document.getElementById('schoolNameDisplay');
  if (SCHOOL_INFO?.name) {
    document.title = `เข้าสู่ระบบ - ${SCHOOL_INFO.name}`;
    if (schoolNameDisplay) {
      schoolNameDisplay.innerHTML = `<i class="fa-solid fa-school"></i> ${SCHOOL_INFO.name}`;
    }
  }

  const loginSection = document.getElementById('loginSection');
  const registerSection = document.getElementById('registerSection');
  const switchToRegisterLink = document.getElementById('switchToRegisterLink');
  const switchToLoginLink = document.getElementById('switchToLoginLink');

  const submitLoginBtn = document.getElementById('submitLoginBtn');
  const loginErrorMsg = document.getElementById('loginErrorMsg');
  const loginErrorText = document.getElementById('loginErrorText');

  const submitRegisterBtn = document.getElementById('submitRegisterBtn');
  const regErrorMsg = document.getElementById('regErrorMsg');
  const regErrorText = document.getElementById('regErrorText');

  const googleLoginBtn = document.getElementById('googleLoginBtn');
  const googleRegisterBtn = document.getElementById('googleRegisterBtn');

  const googleSetupModal = document.getElementById('googleSetupModal');
  const submitModalBtn = document.getElementById('submitModalBtn');

  const regAvailableChipsContainer = document.getElementById('regAvailableChipsContainer');
  const modalAvailableChipsContainer = document.getElementById('modalAvailableChipsContainer');

  // DOM Elements สำหรับลืมรหัสผ่าน
  const forgotPasswordLink = document.getElementById('forgotPasswordLink');
  const forgotPasswordModal = document.getElementById('forgotPasswordModal');
  const forgotEmailInput = document.getElementById('forgotEmailInput');
  const cancelForgotPwdBtn = document.getElementById('cancelForgotPwdBtn');
  const submitForgotPwdBtn = document.getElementById('submitForgotPwdBtn');

  if (forgotPasswordLink && forgotPasswordModal) {
    forgotPasswordLink.onclick = (e) => {
      e.preventDefault();
      const typedEmail = document.getElementById('loginEmail')?.value.trim() || '';
      if (forgotEmailInput) forgotEmailInput.value = typedEmail;
      forgotPasswordModal.style.display = 'flex';
      setTimeout(() => forgotEmailInput?.focus(), 100);
    };
  }

  if (cancelForgotPwdBtn && forgotPasswordModal) {
    cancelForgotPwdBtn.onclick = () => {
      forgotPasswordModal.style.display = 'none';
    };
  }

  if (submitForgotPwdBtn) {
    submitForgotPwdBtn.onclick = async () => {
      const targetEmail = (forgotEmailInput?.value || '').trim();
      if (!targetEmail) {
        await popupAlert("กรุณากรอกอีเมลของคุณก่อนครับ", "ข้อมูลไม่ครบถ้วน", "warning");
        forgotEmailInput?.focus();
        return;
      }

      submitForgotPwdBtn.disabled = true;
      submitForgotPwdBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังตรวจสอบอีเมล...';

      try {
        const emailCheck = await validateRealEmail(targetEmail);
        if (!emailCheck.valid) {
          await popupAlert(emailCheck.message, "รูปแบบอีเมลไม่ถูกต้อง", "warning");
          forgotEmailInput?.focus();
          return;
        }

        const userSnap = await getDocs(
          query(collection(db, "users"), where("email", "==", emailCheck.email))
        );
        if (userSnap.empty) {
          await popupAlert(
            "ไม่พบอีเมลนี้ลงทะเบียนอยู่ในระบบ กรุณาตรวจสอบอีเมลที่ใช้สมัครสมาชิกอีกครั้ง",
            "ไม่พบบัญชีผู้ใช้",
            "warning"
          );
          forgotEmailInput?.focus();
          return;
        }

        auth.languageCode = 'th';
        await sendPasswordResetEmail(auth, emailCheck.email);
        forgotPasswordModal.style.display = 'none';
        await popupAlert(
          `ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่อีเมล ${emailCheck.email} เรียบร้อยแล้ว!\nกรุณาตรวจสอบกล่องจดหมาย (หรือโฟลเดอร์จดหมายขยะ) ของคุณ`,
          "ส่งลิงก์รีเซ็ตรหัสผ่านสำเร็จ",
          "success"
        );
      } catch (err) {
        console.error("Forgot password error:", err);
        await popupAlert(`ไม่สามารถส่งอีเมลรีเซ็ตได้: ${err.message}`, "เกิดข้อผิดพลาด", "danger");
      } finally {
        submitForgotPwdBtn.disabled = false;
        submitForgotPwdBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> ส่งลิงก์เปลี่ยนรหัสผ่าน';
      }
    };
  }

  // 📌 ฟังก์ชันดึงรายชื่อห้องทั้งหมดในระบบจาก Firestore
  async function fetchAvailableRoomsList() {
    try {
      const templateDoc = await getDoc(doc(db, "settings", "room_template"));
      if (templateDoc.exists() && templateDoc.data().rooms) {
        const roomsObj = templateDoc.data().rooms;
        const extractedRooms = Object.values(roomsObj).map(r => {
          const rawName = r.name || '';
          return rawName.replace(/ห้อง\s*/g, '').trim();
        }).filter(Boolean);

        allAvailableRooms = Array.from(new Set(extractedRooms)).sort((a, b) => {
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
      renderRegAvailableRoomChips();
      renderModalAvailableRoomChips();
    }
  }

  function renderRoomChips(containerId, roomsArray, onRemoveCallback) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = roomsArray.map((room, index) => `
      <div class="room-chip" style="background: var(--primary-color, #319795); color: #fff; padding: 4px 10px; border-radius: 16px; font-size: 0.85rem; display: inline-flex; align-items: center; gap: 6px; font-weight: 500; margin: 2px;">
        <span>ห้อง ${escapeHtml(room)}</span>
        <i class="fa-solid fa-xmark remove-room-btn" data-index="${index}" style="cursor: pointer; color: #feebc8;"></i>
      </div>
    `).join('');

    container.querySelectorAll('.remove-room-btn').forEach(btn => {
      btn.onclick = (e) => {
        const index = parseInt(e.target.getAttribute('data-index'), 10);
        if (typeof onRemoveCallback === 'function') {
          onRemoveCallback(index);
        }
      };
    });
  }

  function updateRegChips() {
    renderRoomChips('regRoomChips', registerAssignedRooms, (idx) => {
      registerAssignedRooms.splice(idx, 1);
      updateRegChips();
      renderRegAvailableRoomChips();
    });
  }

  function updateModalChips() {
    renderRoomChips('modalRoomChips', modalAssignedRooms, (idx) => {
      modalAssignedRooms.splice(idx, 1);
      updateModalChips();
      renderModalAvailableRoomChips();
    });
  }

  function renderRegAvailableRoomChips() {
    if (!regAvailableChipsContainer) return;

    if (allAvailableRooms.length === 0) {
      regAvailableChipsContainer.innerHTML = '<span style="font-size: 0.8rem; color: #a0aec0;">ยังไม่มีรายการห้องในระบบ สามารถพิมพ์เลขห้องด้านบนแล้วกดเพิ่มได้เลย</span>';
      return;
    }

    let html = '';
    allAvailableRooms.forEach(roomNum => {
      const isSelected = registerAssignedRooms.includes(roomNum);
      html += `
        <button type="button" class="quick-room-btn ${isSelected ? 'selected' : ''}" data-room="${escapeHtml(roomNum)}" style="
          padding: 4px 8px;
          border-radius: 12px;
          font-size: 0.8rem;
          cursor: pointer;
          transition: all 0.2s;
          border: 1px solid ${isSelected ? 'var(--primary-color, #319795)' : 'rgba(255,255,255,0.2)'};
          background: ${isSelected ? 'var(--primary-color, #319795)' : 'rgba(0,0,0,0.2)'};
          color: ${isSelected ? '#fff' : 'var(--text-main, #fff)'};
          font-weight: ${isSelected ? '600' : 'normal'};
          margin: 2px;
        ">
          ${isSelected ? '<i class="fa-solid fa-check" style="margin-right: 3px;"></i>' : '+ '}ห้อง ${escapeHtml(roomNum)}
        </button>
      `;
    });

    regAvailableChipsContainer.innerHTML = html;

    regAvailableChipsContainer.querySelectorAll('.quick-room-btn').forEach(btn => {
      btn.onclick = () => {
        const roomNum = btn.getAttribute('data-room');
        const index = registerAssignedRooms.indexOf(roomNum);
        if (index > -1) registerAssignedRooms.splice(index, 1);
        else registerAssignedRooms.push(roomNum);
        updateRegChips();
        renderRegAvailableRoomChips();
      };
    });
  }

  function renderModalAvailableRoomChips() {
    if (!modalAvailableChipsContainer) return;

    if (allAvailableRooms.length === 0) {
      modalAvailableChipsContainer.innerHTML = '<span style="font-size: 0.8rem; color: #a0aec0;">ยังไม่มีรายการห้องในระบบ สามารถพิมพ์เลขห้องด้านบนแล้วกดเพิ่มได้เลย</span>';
      return;
    }

    let html = '';
    allAvailableRooms.forEach(roomNum => {
      const isSelected = modalAssignedRooms.includes(roomNum);
      html += `
        <button type="button" class="quick-room-btn ${isSelected ? 'selected' : ''}" data-room="${escapeHtml(roomNum)}" style="
          padding: 4px 8px;
          border-radius: 12px;
          font-size: 0.8rem;
          cursor: pointer;
          transition: all 0.2s;
          border: 1px solid ${isSelected ? 'var(--primary-color, #319795)' : 'rgba(255,255,255,0.2)'};
          background: ${isSelected ? 'var(--primary-color, #319795)' : 'rgba(0,0,0,0.2)'};
          color: ${isSelected ? '#fff' : 'var(--text-main, #fff)'};
          font-weight: ${isSelected ? '600' : 'normal'};
          margin: 2px;
        ">
          ${isSelected ? '<i class="fa-solid fa-check" style="margin-right: 3px;"></i>' : '+ '}ห้อง ${escapeHtml(roomNum)}
        </button>
      `;
    });

    modalAvailableChipsContainer.innerHTML = html;

    modalAvailableChipsContainer.querySelectorAll('.quick-room-btn').forEach(btn => {
      btn.onclick = () => {
        const roomNum = btn.getAttribute('data-room');
        const index = modalAssignedRooms.indexOf(roomNum);
        if (index > -1) modalAssignedRooms.splice(index, 1);
        else modalAssignedRooms.push(roomNum);
        updateModalChips();
        renderModalAvailableRoomChips();
      };
    });
  }

  const regRoomInput = document.getElementById('regRoomInput');
  const regAddRoomBtn = document.getElementById('regAddRoomBtn');

  async function addRegRoom() {
    const roomVal = regRoomInput.value.trim().replace(/ห้อง\s*/g, '');
    if (!roomVal) {
      await popupAlert("กรุณากรอกหมายเลขห้องก่อนกดเพิ่มครับ", "ยังไม่ได้กรอกหมายเลขห้อง", "warning");
      return;
    }
    if (registerAssignedRooms.includes(roomVal)) {
      await popupAlert(`หมายเลขห้อง ${roomVal} ถูกเพิ่มไปแล้วครับ`, "ข้อมูลซ้ำ", "warning");
      return;
    }
    registerAssignedRooms.push(roomVal);
    regRoomInput.value = '';
    updateRegChips();
    renderRegAvailableRoomChips();
  }

  if (regAddRoomBtn) regAddRoomBtn.onclick = addRegRoom;
  if (regRoomInput) {
    regRoomInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addRegRoom();
      }
    };
  }

  const modalRoomInput = document.getElementById('modalRoomInput');
  const modalAddRoomBtn = document.getElementById('modalAddRoomBtn');

  async function addModalRoom() {
    const roomVal = modalRoomInput.value.trim().replace(/ห้อง\s*/g, '');
    if (!roomVal) {
      await popupAlert("กรุณากรอกหมายเลขห้องก่อนกดเพิ่มครับ", "ยังไม่ได้กรอกหมายเลขห้อง", "warning");
      return;
    }
    if (modalAssignedRooms.includes(roomVal)) {
      await popupAlert(`หมายเลขห้อง ${roomVal} ถูกเพิ่มไปแล้วครับ`, "ข้อมูลซ้ำ", "warning");
      return;
    }
    modalAssignedRooms.push(roomVal);
    modalRoomInput.value = '';
    updateModalChips();
    renderModalAvailableRoomChips();
  }

  if (modalAddRoomBtn) modalAddRoomBtn.onclick = addModalRoom;
  if (modalRoomInput) {
    modalRoomInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addModalRoom();
      }
    };
  }

  if (switchToRegisterLink) {
    switchToRegisterLink.onclick = (e) => {
      e.preventDefault();
      if (loginErrorMsg) loginErrorMsg.style.display = 'none';
      fetchAvailableRoomsList();
      loginSection.style.display = 'none';
      registerSection.style.display = 'block';
    };
  }

  if (switchToLoginLink) {
    switchToLoginLink.onclick = (e) => {
      e.preventDefault();
      if (regErrorMsg) regErrorMsg.style.display = 'none';
      registerSection.style.display = 'none';
      loginSection.style.display = 'block';
    };
  }

  function promptForcePasswordReset(user, userData) {
    return new Promise((resolve) => {
      const modal = document.getElementById('forceResetPasswordModal');
      const subtitleEl = document.getElementById('forceResetUserSubtitle');
      const newPwdInput = document.getElementById('newForcePassword');
      const confirmPwdInput = document.getElementById('confirmForcePassword');
      const errBox = document.getElementById('forceResetErrorMsg');
      const errText = document.getElementById('forceResetErrorText');
      const submitBtn = document.getElementById('submitForceResetBtn');
      const cancelBtn = document.getElementById('cancelForceResetBtn');

      if (!modal) {
        resolve(true);
        return;
      }

      const isPasswordProvider = Array.isArray(user.providerData) &&
        user.providerData.some(p => p.providerId === 'password');

      if (!isPasswordProvider && user.email) {
        auth.languageCode = 'th';
        sendPasswordResetEmail(auth, user.email)
          .then(async () => {
            await updateDoc(doc(db, "users", user.uid), {
              forcePasswordReset: false,
              passwordChangedAt: serverTimestamp()
            });
            await popupAlert(
              `ผู้ดูแลระบบได้แจ้งรีเซ็ตรหัสผ่านของคุณ\nระบบได้ส่งลิงก์ตั้งรหัสผ่านไปที่อีเมล ${user.email} เรียบร้อยแล้ว`,
              "แจ้งรีเซ็ตรหัสผ่าน",
              "info"
            );
            resolve(true);
          })
          .catch(() => resolve(true));
        return;
      }

      const displayName = (userData?.name || user.displayName || user.email || '').trim();
      if (subtitleEl) {
        subtitleEl.textContent = `บัญชี "${displayName}" ได้รับคำสั่งรีเซ็ตรหัสผ่าน กรุณาตั้งรหัสผ่านใหม่ด้วยตนเองก่อนเข้าใช้งาน`;
      }
      if (newPwdInput) newPwdInput.value = '';
      if (confirmPwdInput) confirmPwdInput.value = '';
      if (errBox) errBox.style.display = 'none';

      modal.style.display = 'flex';
      setTimeout(() => newPwdInput?.focus(), 100);

      const showModalError = (msg) => {
        if (errBox && errText) {
          errText.textContent = msg;
          errBox.style.display = 'block';
        }
      };

      cancelBtn.onclick = async () => {
        modal.style.display = 'none';
        await signOut(auth).catch(() => {});
        resolve(false);
      };

      submitBtn.onclick = async () => {
        if (errBox) errBox.style.display = 'none';
        const newPwd = (newPwdInput?.value || '').trim();
        const confirmPwd = (confirmPwdInput?.value || '').trim();

        if (newPwd.length < 6) {
          showModalError("รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร");
          newPwdInput?.focus();
          return;
        }

        if (newPwd !== confirmPwd) {
          showModalError("รหัสผ่านใหม่และยืนยันรหัสผ่านไม่ตรงกัน");
          confirmPwdInput?.focus();
          return;
        }

        submitBtn.disabled = true;
        try {
          await updatePassword(user, newPwd);
          await updateDoc(doc(db, "users", user.uid), {
            forcePasswordReset: false,
            passwordChangedAt: serverTimestamp()
          });
          modal.style.display = 'none';
          await popupAlert(
            "ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว! กรุณาจำรหัสผ่านใหม่นี้ไว้ใช้ในการเข้าสู่ระบบครั้งถัดไป",
            "เปลี่ยนรหัสผ่านสำเร็จ",
            "success"
          );
          resolve(true);
        } catch (err) {
          console.error("Update password error:", err);
          showModalError(`ไม่สามารถเปลี่ยนรหัสผ่านได้: ${err.message}`);
        } finally {
          submitBtn.disabled = false;
        }
      };
    });
  }

  // 📌 ตรวจสอบสิทธิ์ผู้ใช้งาน (ต้องยืนยันอีเมลจริงก่อนจึงจะสร้างโปรไฟล์ในระบบได้)
  async function checkUserApproval(user, isEmailPasswordLogin = false) {
    try {
      // โหลดสถานะล่าสุดของบัญชีจาก Firebase Auth
      await user.reload();

      // 📌 1. บังคับยืนยันอีเมลจริงก่อนทำรายการใด ๆ ทั้งสิ้น
      if (isEmailPasswordLogin && !user.emailVerified) {
        const resend = await popupConfirm(
          `อีเมล "${user.email}" ยังไม่ได้กดยืนยันตัวตนผ่านลิงก์ในอีเมล!\n\n` +
          `หากคุณกรอกอีเมลที่ไม่มีอยู่จริง ระบบจะไม่ส่งคำขอสมัครสมาชิกให้ผู้ดูแลระบบ\n` +
          `กรุณาเปิดกล่องจดหมายในอีเมลจริงของคุณแล้วกดลิงก์ยืนยันก่อน\n\n` +
          `ต้องการให้ระบบส่งลิงก์ยืนยันไปที่อีเมลอีกครั้งหรือไม่?`,
          "ยังไม่ได้ยืนยันอีเมล",
          "ส่งลิงก์ยืนยันอีกครั้ง",
          "ปิด"
        );
        if (resend) {
          auth.languageCode = 'th';
          await sendEmailVerification(user).catch(() => {});
          await popupAlert(
            `ส่งลิงก์ยืนยันตัวตนไปที่อีเมล ${user.email} อีกครั้งเรียบร้อยแล้ว`,
            "ส่งอีเมลยืนยันสำเร็จ",
            "success"
          );
        }
        await signOut(auth).catch(() => {});
        showLoginError("กรุณายืนยันตัวตนผ่านลิงก์ในอีเมลจริงของคุณก่อนจึงจะส่งคำขอสมัครได้");
        return;
      }

      const userDocRef = doc(db, "users", user.uid);
      const userDocSnap = await getDoc(userDocRef);

      if (userDocSnap.exists()) {
        const userData = userDocSnap.data();
        const userRole = userData.role || 'inspector';

        if (userData.isSuspended === true) {
          localStorage.setItem('isInspectorLoggedIn', 'false');
          await signOut(auth).catch(() => {});
          showLoginError(`บัญชีนี้ถูกระงับการใช้งานชั่วคราว (${userData.suspendReason || 'กรุณาติดต่อผู้ดูแลระบบ'})`);
          return;
        }

        if (userData.forcePasswordReset === true) {
          const resetCompleted = await promptForcePasswordReset(user, userData);
          if (!resetCompleted) {
            showLoginError("กรุณาตั้งรหัสผ่านใหม่ให้เรียบร้อยก่อนเข้าสู่ระบบ");
            return;
          }
        }

        if (userRole === 'admin' || userData.isApproved === true) {
          const displayName = (userData.name || user.displayName || user.email || '').trim();
          const roomsArr = Array.isArray(userData.assignedRooms) 
            ? userData.assignedRooms 
            : (userData.assignedRooms ? [userData.assignedRooms] : []);
          const roomsText = roomsArr.length > 0 ? `ห้อง ${roomsArr.join(', ')}` : 'ไม่ได้ระบุ (ไม่มีห้องที่ดูแล)';

          localStorage.setItem('isInspectorLoggedIn', 'true');
          localStorage.setItem('inspectorName', displayName);
          localStorage.setItem('userRole', userRole);
          localStorage.setItem('assignedRooms', JSON.stringify(roomsArr));
          localStorage.setItem('currentUserId', user.uid);
          if (userData.permissions) {
            localStorage.setItem('userPermissions', JSON.stringify(userData.permissions));
          }
          if (Array.isArray(userData.allowedServices)) {
            localStorage.setItem('allowedServices', JSON.stringify(userData.allowedServices));
          }

          const roleTitle = userRole === 'admin' ? 'ผู้ดูแลระบบ (Admin)' : 'ผู้ตรวจสอบ';
          await popupAlert(
            `ชื่อผู้ใช้: ${displayName}\nเข้าสู่ระบบในฐานะ: [${roleTitle}]\nห้องที่รับผิดชอบ: ${roomsText}`,
            "เข้าสู่ระบบสำเร็จ!",
            "success"
          );

          const isSubPage = window.location.pathname.includes('/pages/');
          window.location.href = isSubPage ? '../index.html' : './index.html';
        } else {
          localStorage.setItem('isInspectorLoggedIn', 'false');
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('userRole');
          localStorage.removeItem('assignedRooms');
          await signOut(auth).catch(() => {});
          showLoginError("บัญชีนี้ยืนยันอีเมลแล้ว แต่อยู่ระหว่างรอผู้ดูแลระบบอนุมัติสิทธิ์การใช้งาน");
        }
      } else {
        // 📌 2. ยืนยันอีเมลจริงเรียบร้อยแล้ว (ทั้ง Google และ Email ที่กดลิงก์ยืนยันแล้ว)
        // ตรวจสอบว่ามีข้อมูลที่กรอกค้างไว้ตอนสมัครหรือไม่
        const savedDraftRaw = localStorage.getItem(`pending_reg_${user.uid}`);
        if (savedDraftRaw) {
          const draft = JSON.parse(savedDraftRaw);
          await setDoc(userDocRef, {
            uid: user.uid,
            name: draft.name,
            email: user.email,
            assignedRooms: draft.assignedRooms || [],
            role: 'inspector',
            isApproved: false,
            emailVerified: true,
            createdAt: serverTimestamp()
          });
          localStorage.removeItem(`pending_reg_${user.uid}`);
          await signOut(auth).catch(() => {});

          const roomsText = draft.assignedRooms?.length > 0 ? `ห้อง ${draft.assignedRooms.join(', ')}` : 'ไม่ได้ระบุ';
          await popupAlert(
            `ชื่อผู้ใช้: ${draft.name} (${user.email})\n` +
            `ห้องที่รับผิดชอบ: ${roomsText}\n` +
            `สถานะ: [ผู้ตรวจสอบ - รออนุมัติสิทธิ์]\n\n` +
            `กรุณารอผู้ดูแลระบบอนุมัติสิทธิ์ก่อนเข้าใช้งาน`,
            "ยืนยันอีเมลจริงและส่งคำขอสมัครสำเร็จ!",
            "success"
          );
          return;
        }

        // กรณีเข้าครั้งแรกและยังไม่มีข้อมูลโปรไฟล์ (เปิด Modal ให้กรอกชื่อและห้อง)
        pendingGoogleUser = user;
        const cleanName = user.displayName ? user.displayName.replace(/^[A-Z0-9_]+/, '').trim() : '';
        document.getElementById('modalFullName').value = cleanName;
        modalAssignedRooms = [];
        await fetchAvailableRoomsList();
        updateModalChips();
        if (googleSetupModal) googleSetupModal.style.display = 'flex';
      }
    } catch (err) {
      console.error("Firestore Permission Error:", err);
      showLoginError("ไม่สามารถตรวจสอบสิทธิ์ได้ กรุณาตรวจสอบการเชื่อมต่อ");
    }
  }

  // 📌 ยืนยันข้อมูล Modal
  if (submitModalBtn) {
    submitModalBtn.onclick = async () => {
      const titleSelect = document.getElementById('modalTitle');
      const title = titleSelect ? titleSelect.value : '';
      const nameInput = document.getElementById('modalFullName').value.trim();

      if (!title) {
        await popupAlert("กรุณาเลือกคำนำหน้านามก่อนทำรายการครับ", "ข้อมูลไม่ครบถ้วน", "warning");
        titleSelect.focus();
        return;
      }

      if (!nameInput) {
        await popupAlert("กรุณากรอกชื่อ-นามสกุลจริงก่อนทำรายการครับ", "ข้อมูลไม่ครบถ้วน", "warning");
        document.getElementById('modalFullName').focus();
        return;
      }

      const fullDisplayName = `${title}${nameInput}`;
      const roomsText = modalAssignedRooms.length > 0 ? `ห้อง ${modalAssignedRooms.join(', ')}` : 'ไม่ได้ระบุ';

      try {
        if (existingUserToUpdate) {
          const userDocRef = doc(db, "users", existingUserToUpdate.uid);
          await updateDoc(userDocRef, {
            name: fullDisplayName,
            assignedRooms: modalAssignedRooms
          });

          if (googleSetupModal) googleSetupModal.style.display = 'none';
          await popupAlert(
            `ห้องที่รับผิดชอบ: ${roomsText}\n\nระบบจะทำการเข้าสู่ระบบให้อัตโนมัติ`,
            "อัปเดตข้อมูลสำเร็จ!",
            "success"
          );

          const currentUser = auth.currentUser;
          existingUserToUpdate = null;
          modalAssignedRooms = [];
          updateModalChips();

          if (currentUser) {
            await checkUserApproval(currentUser, false);
          }
          return;
        }

        if (pendingGoogleUser) {
          const userDocRef = doc(db, "users", pendingGoogleUser.uid);
          await setDoc(userDocRef, {
            uid: pendingGoogleUser.uid,
            name: fullDisplayName,
            email: pendingGoogleUser.email,
            assignedRooms: modalAssignedRooms,
            role: 'inspector',
            isApproved: false,
            emailVerified: true,
            createdAt: serverTimestamp()
          });

          if (googleSetupModal) googleSetupModal.style.display = 'none';

          localStorage.setItem('isInspectorLoggedIn', 'false');
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('userRole');
          localStorage.removeItem('assignedRooms');
          await signOut(auth).catch(() => {});

          await popupAlert(
            `ชื่อผู้ใช้: ${fullDisplayName} (${pendingGoogleUser.email})\nห้องที่รับผิดชอบ: ${roomsText}\nสถานะ: [ผู้ตรวจสอบ - รออนุมัติสิทธิ์]\n\nกรุณารอผู้ดูแลระบบอนุมัติสิทธิ์ก่อนเข้าใช้งาน`,
            "ส่งคำขอลงทะเบียนเรียบร้อยแล้ว!",
            "success"
          );
          pendingGoogleUser = null;
          modalAssignedRooms = [];
          updateModalChips();
        }
      } catch (err) {
        console.error("Error saving setup:", err);
        await popupAlert("เกิดข้อผิดพลาดในการบันทึกข้อมูล กรุณาลองใหม่อีกครั้ง", "บันทึกไม่สำเร็จ", "danger");
      }
    };
  }

  function showLoginError(msg) {
    if (loginErrorMsg && loginErrorText) {
      loginErrorText.textContent = msg;
      loginErrorMsg.style.display = 'block';
    }
  }

  function showRegError(msg) {
    if (regErrorMsg && regErrorText) {
      regErrorText.textContent = msg;
      regErrorMsg.style.display = 'block';
    }
  }

  // 📌 Login ด้วย Email / Password
  async function handleEmailLogin() {
    if (loginErrorMsg) loginErrorMsg.style.display = 'none';
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value.trim();

    if (!email) {
      await popupAlert("กรุณากรอกอีเมลผู้ใช้งานครับ", "ข้อมูลไม่ครบถ้วน", "warning");
      document.getElementById('loginEmail').focus();
      return;
    }

    const emailCheck = await validateRealEmail(email);
    if (!emailCheck.valid) {
      showLoginError(emailCheck.message);
      document.getElementById('loginEmail').focus();
      return;
    }

    if (!password) {
      await popupAlert("กรุณากรอกรหัสผ่านครับ", "ข้อมูลไม่ครบถ้วน", "warning");
      document.getElementById('loginPassword').focus();
      return;
    }

    try {
      const userCredential = await signInWithEmailAndPassword(auth, emailCheck.email, password);
      await checkUserApproval(userCredential.user, true);
    } catch (error) {
      console.error("Login Error:", error);
      showLoginError("อีเมลหรือรหัสผ่านไม่ถูกต้อง");
    }
  }

  if (submitLoginBtn) {
    submitLoginBtn.onclick = handleEmailLogin;
  }

  const loginPasswordInput = document.getElementById('loginPassword');
  if (loginPasswordInput) {
    loginPasswordInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleEmailLogin();
      }
    };
  }

  // 📌 Register ด้วย Email / Password
  // จะยังไม่บันทึกคำขออนุมัติลงฐานข้อมูลจนกว่าผู้ใช้จะกดยืนยันลิงก์ในอีเมลจริงแล้วกลับมาล็อกอิน
  if (submitRegisterBtn) {
    submitRegisterBtn.onclick = async () => {
      if (regErrorMsg) regErrorMsg.style.display = 'none';
      const titleSelect = document.getElementById('regTitle');
      const title = titleSelect ? titleSelect.value : '';
      const nameInput = document.getElementById('regFullName').value.trim();
      const email = document.getElementById('regEmail').value.trim();
      const password = document.getElementById('regPassword').value.trim();

      if (!title) {
        await popupAlert("กรุณาเลือกคำนำหน้านามก่อนครับ", "ข้อมูลไม่ครบถ้วน", "warning");
        titleSelect.focus();
        return;
      }

      if (!nameInput) {
        await popupAlert("กรุณากรอกชื่อ-นามสกุลก่อนครับ", "ข้อมูลไม่ครบถ้วน", "warning");
        document.getElementById('regFullName').focus();
        return;
      }

      if (!email) {
        await popupAlert("กรุณากรอกอีเมลก่อนครับ", "ข้อมูลไม่ครบถ้วน", "warning");
        document.getElementById('regEmail').focus();
        return;
      }

      submitRegisterBtn.disabled = true;
      submitRegisterBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังตรวจสอบอีเมลจริง...';

      try {
        const emailCheck = await validateRealEmail(email);
        if (!emailCheck.valid) {
          await popupAlert(emailCheck.message, "รูปแบบอีเมลไม่ถูกต้อง", "warning");
          showRegError(emailCheck.message);
          document.getElementById('regEmail').focus();
          return;
        }

        if (!password) {
          await popupAlert("กรุณากำหนดรหัสผ่านก่อนครับ", "ข้อมูลไม่ครบถ้วน", "warning");
          document.getElementById('regPassword').focus();
          return;
        }

        if (password.length < 6) {
          await popupAlert("รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษรขึ้นไปครับ", "รหัสผ่านสั้นเกินไป", "warning");
          document.getElementById('regPassword').focus();
          return;
        }

        const fullDisplayName = `${title}${nameInput}`;

        // สร้างบัญชี Auth และส่งอีเมลยืนยันตัวตนไปยังกล่องจดหมายจริง
        const userCredential = await createUserWithEmailAndPassword(auth, emailCheck.email, password);
        const user = userCredential.user;

        await updateProfile(user, { displayName: fullDisplayName }).catch(() => {});

        // เก็บข้อมูลร่างไว้ชั่วคราว (ยังไม่ส่งคำขออนุมัติเข้า Firestore จนกว่าจะยืนยันอีเมลจริง)
        localStorage.setItem(`pending_reg_${user.uid}`, JSON.stringify({
          name: fullDisplayName,
          assignedRooms: [...registerAssignedRooms]
        }));

        auth.languageCode = 'th';
        await sendEmailVerification(user);
        await signOut(auth).catch(() => {});

        await popupAlert(
          `ระบบได้ส่งลิงก์ยืนยันตัวตนไปที่อีเมล:\n${emailCheck.email}\n\n` +
          `หากกรอกอีเมลที่ไม่มีอยู่จริง จะไม่สามารถรับลิงก์ยืนยันและจะไม่มีการส่งคำขอสมัครสมาชิกเข้าระบบ\n\n` +
          `ขั้นตอนถัดไป:\n` +
          `1. เปิดอีเมลของคุณแล้วกดลิงก์ยืนยันตัวตน\n` +
          `2. กลับมาเข้าสู่ระบบอีกครั้งเพื่อส่งคำขออนุมัติให้ผู้ดูแลระบบ`,
          "ขั้นตอนที่ 1/2: กรุณายืนยันอีเมลจริงของคุณ!",
          "info"
        );

        if (titleSelect) titleSelect.value = '';
        document.getElementById('regFullName').value = '';
        document.getElementById('regEmail').value = '';
        document.getElementById('regPassword').value = '';
        registerAssignedRooms = [];
        updateRegChips();

        registerSection.style.display = 'none';
        loginSection.style.display = 'block';
        document.getElementById('loginEmail').value = emailCheck.email;
      } catch (error) {
        console.error("Registration Error:", error);
        if (error.code === 'auth/email-already-in-use') {
          await popupAlert(
            "อีเมลนี้ถูกใช้งานในระบบแล้ว กรุณาใช้อีเมลอื่น หรือสลับไปหน้าเข้าสู่ระบบ",
            "อีเมลนี้ถูกใช้งานแล้ว",
            "warning"
          );
          showRegError("อีเมลนี้ถูกใช้งานในระบบแล้ว");
        } else {
          await popupAlert(
            "เกิดข้อผิดพลาดในการสมัครสมาชิก โปรดลองใหม่อีกครั้ง",
            "สมัครสมาชิกไม่สำเร็จ",
            "danger"
          );
          showRegError("เกิดข้อผิดพลาดในการสมัครสมาชิก โปรดลองใหม่อีกครั้ง");
        }
      } finally {
        submitRegisterBtn.disabled = false;
        submitRegisterBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> ส่งคำขอสมัครสมาชิก';
      }
    };
  }

  // Login / Register ด้วย Google (Google ยืนยันตัวตนอีเมลจริงให้อัตโนมัติ 100%)
  const handleGoogleAuth = async () => {
    if (loginErrorMsg) loginErrorMsg.style.display = 'none';
    try {
      const result = await signInWithPopup(auth, googleProvider);
      await checkUserApproval(result.user, false);
    } catch (error) {
      console.error("Google Auth Full Error:", error);
      if (error.code === 'auth/popup-closed-by-user') {
        showLoginError("คุณได้ยกเลิกหรือปิดหน้าต่างเข้าสู่ระบบ Google");
      } else if (error.code === 'auth/unauthorized-domain') {
        showLoginError("โดเมนนี้ยังไม่ได้รับอนุญาตใน Firebase Authentication (Authorized domains)");
      } else {
        showLoginError(`ข้อผิดพลาด Google (${error.code || 'unknown'})`);
      }
    }
  };

  if (googleLoginBtn) googleLoginBtn.onclick = handleGoogleAuth;
  if (googleRegisterBtn) googleRegisterBtn.onclick = handleGoogleAuth;

  fetchAvailableRoomsList();
});
