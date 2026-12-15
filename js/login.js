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
  arrayUnion,
  serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { auth, db } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let pendingGoogleUser = null;
let existingUserToUpdate = null;

// ============================================================================
// ตัวแปรจัดเก็บรายการห้อง (แยกส่วนชัดเจน: หมายเลขห้อง vs ห้องเรียน เช่น HIT-2/1)
// ============================================================================
let registerAssignedRooms = [];       // หมายเลขห้องที่เลือกตอนสมัครสมาชิก (เช่น ["421"])
let modalAssignedRooms = [];          // หมายเลขห้องที่เลือกใน Modal Google (เช่น ["421"])
let allAvailableRooms = [];           // หมายเลขห้องทั้งหมดที่มีในระบบ (settings/room_template, rooms)

let registerManagedClassRooms = [];   // ห้องเรียนที่เลือกตอนสมัครสมาชิก (เช่น [{ id, name: "HIT-2/1" }])
let modalManagedClassRooms = [];      // ห้องเรียนที่เลือกใน Modal Google (เช่น [{ id, name: "HIT-2/1" }])
let allAvailableClassRooms = [];      // ห้องเรียนทั้งหมดจาก intern_class_rooms (เช่น HIT-2/1)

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
      background: var(--card-bg, #181a20);
      color: var(--text-main, #e0e6ed);
      border: 1px solid var(--modal-border, #2d323f);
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
      background: rgba(46, 204, 113, 0.16);
      color: var(--primary-green, #2ecc71);
      border: 1px solid rgba(46, 204, 113, 0.4);
    }
    .login-custom-popup-icon.warning {
      background: rgba(241, 196, 15, 0.16);
      color: #f1c40f;
      border: 1px solid rgba(241, 196, 15, 0.4);
    }
    .login-custom-popup-icon.danger {
      background: rgba(231, 76, 60, 0.16);
      color: #e74c3c;
      border: 1px solid rgba(231, 76, 60, 0.4);
    }
    .login-custom-popup-icon.info {
      background: rgba(52, 152, 219, 0.16);
      color: #3498db;
      border: 1px solid rgba(52, 152, 219, 0.4);
    }
    .login-custom-popup-title {
      margin: 0 0 8px;
      font-size: 1.14rem;
      font-weight: 600;
    }
    .login-custom-popup-msg {
      margin: 0 0 20px;
      font-size: 0.92rem;
      color: var(--textarea-read, #a0aec0);
      line-height: 1.55;
      white-space: pre-line;
      word-break: break-word;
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
      background: var(--primary-green, #2ecc71);
      color: #ffffff;
    }
    .login-popup-btn.primary:hover {
      background: var(--primary-hover, #27ae60);
      transform: translateY(-1px);
    }
    .login-popup-btn.danger {
      background: #e74c3c;
      color: #ffffff;
    }
    .login-popup-btn.outline {
      background: var(--input-bg, #101216);
      color: inherit;
      border-color: var(--modal-border, #2d323f);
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

// ============================================================================
// เชื่อมต่อบันทึกครูที่ปรึกษา/ผู้ดูแลเข้ากับคอลเลกชัน intern_class_rooms (เช่น HIT-2/1)
// ============================================================================
async function syncUserClassRoomsToFirestore(uid, fullDisplayName, selectedClassRooms = []) {
  if (!uid || !Array.isArray(selectedClassRooms) || selectedClassRooms.length === 0) return;

  for (const crItem of selectedClassRooms) {
    const crId = typeof crItem === 'string' ? crItem : crItem?.id;
    const crName = typeof crItem === 'string' ? crItem : crItem?.name;
    let targetDocId = crId || '';

    if (!targetDocId && crName) {
      const found = allAvailableClassRooms.find(c => c.name === crName);
      if (found) targetDocId = found.id;
    }

    if (!targetDocId) continue;

    try {
      const payload = {
        advisorUids: arrayUnion(uid),
        updatedAt: serverTimestamp()
      };
      if (fullDisplayName) {
        payload.advisorNames = arrayUnion(fullDisplayName);
      }
      await updateDoc(doc(db, "intern_class_rooms", targetDocId), payload);
    } catch (err) {
      console.warn(`Sync classRoom (${crName || targetDocId}) deferred:`, err.message);
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const schoolNameDisplay = document.getElementById('schoolNameDisplay');
  if (SCHOOL_INFO?.name) {
    document.title = `เข้าสู่ระบบ - ${SCHOOL_INFO.name}`;
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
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

  // Elements ส่วนชั้นเรียนของตัวเอง (ownClass)
  const regOwnClassInput = document.getElementById('regOwnClassInput');
  const regOwnClassQuickContainer = document.getElementById('regOwnClassQuickContainer');
  const modalOwnClassInput = document.getElementById('modalOwnClassInput');
  const modalOwnClassQuickContainer = document.getElementById('modalOwnClassQuickContainer');

  // Elements ส่วนที่ 1: หมายเลขห้อง (เช่น 421, 421/1)
  const regRoomInput = document.getElementById('regRoomInput');
  const regAddRoomBtn = document.getElementById('regAddRoomBtn');
  const regRoomChips = document.getElementById('regRoomChips');
  const regAvailableChipsContainer = document.getElementById('regAvailableChipsContainer');

  const modalRoomInput = document.getElementById('modalRoomInput');
  const modalAddRoomBtn = document.getElementById('modalAddRoomBtn');
  const modalRoomChips = document.getElementById('modalRoomChips');
  const modalAvailableChipsContainer = document.getElementById('modalAvailableChipsContainer');

  // Elements ส่วนที่ 2: ห้องเรียนที่ดูแล (เช่น HIT-2/1)
  const regClassRoomsContainer = document.getElementById('regClassRoomsContainer');
  const modalClassRoomsContainer = document.getElementById('modalClassRoomsContainer');

  // ============================================================================
  // 0B. ปุ่มแสดง / ซ่อนรหัสผ่าน (Toggle Password Visibility)
  // ============================================================================
  document.querySelectorAll('[data-toggle-pwd]').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-toggle-pwd');
      const inputEl = document.getElementById(targetId);
      const iconEl = btn.querySelector('i');
      if (!inputEl) return;

      const isPassword = inputEl.type === 'password';
      inputEl.type = isPassword ? 'text' : 'password';
      if (iconEl) {
        iconEl.className = isPassword ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
      }
    });
  });

  // ============================================================================
  // 1. ฟังก์ชันสลับหน้า Sign In / Sign Up ผ่านแถบ Bar และลิงก์ด้านล่าง
  // ============================================================================
  function switchAuthTab(mode) {
    if (loginErrorMsg) loginErrorMsg.style.display = 'none';
    if (regErrorMsg) regErrorMsg.style.display = 'none';

    const isRegister = mode === 'register';
    if (isRegister) {
      if (allAvailableRooms.length === 0) fetchAvailableRoomsList();
      if (allAvailableClassRooms.length === 0) fetchAvailableClassRoomsList();
      loginSection.style.display = 'none';
      registerSection.style.display = 'block';
    } else {
      registerSection.style.display = 'none';
      loginSection.style.display = 'block';
    }

    document.querySelectorAll('[data-auth-tab]').forEach(btn => {
      const target = btn.getAttribute('data-auth-tab');
      const isActive = target === (isRegister ? 'register' : 'login');
      btn.classList.toggle('active', isActive);
      btn.classList.toggle('register-tab', isActive && target === 'register');
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
  }

  document.querySelectorAll('[data-auth-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      switchAuthTab(btn.getAttribute('data-auth-tab'));
    });
  });

  if (switchToRegisterLink) {
    switchToRegisterLink.onclick = (e) => {
      e.preventDefault();
      switchAuthTab('register');
    };
  }
  if (switchToLoginLink) {
    switchToLoginLink.onclick = (e) => {
      e.preventDefault();
      switchAuthTab('login');
    };
  }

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
      submitForgotPwdBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> กำลังตรวจสอบ...';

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

  // ============================================================================
  // 2A. ส่วนชั้นเรียนของตัวเอง ("ownClass" เช่น HIT-2/1, ปวช.2/1)
  // ============================================================================
  function renderOwnClassQuickButtonsFor(inputEl, containerEl) {
    if (!containerEl) return;

    const currentVal = (inputEl?.value || '').trim();
    const isNoneSelected = !currentVal;

    const noneBtnHtml = `
      <button type="button" class="room-toggle-btn ${isNoneSelected ? 'selected' : ''}" data-own-class="">
        ${isNoneSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-ban"></i>'}
        <span>ไม่มีชั้นเรียน / ไม่ระบุ</span>
      </button>
    `;

    const classButtonsHtml = allAvailableClassRooms.map(cr => {
      const isSelected = currentVal === cr.name;
      return `
        <button type="button" class="room-toggle-btn ${isSelected ? 'selected' : ''}" data-own-class="${escapeHtml(cr.name)}">
          ${isSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-graduation-cap"></i>'}
          <span>${escapeHtml(cr.name)}</span>
        </button>
      `;
    }).join('');

    containerEl.innerHTML = noneBtnHtml + classButtonsHtml;

    containerEl.querySelectorAll('.room-toggle-btn').forEach(btn => {
      btn.onclick = () => {
        const picked = btn.getAttribute('data-own-class') || '';
        if (inputEl) {
          inputEl.value = (picked && inputEl.value.trim() === picked) ? '' : picked;
        }
        renderOwnClassQuickButtonsFor(inputEl, containerEl);
      };
    });
  }

  function renderAllOwnClassSelectors() {
    renderOwnClassQuickButtonsFor(regOwnClassInput, regOwnClassQuickContainer);
    renderOwnClassQuickButtonsFor(modalOwnClassInput, modalOwnClassQuickContainer);
  }

  if (regOwnClassInput) {
    regOwnClassInput.addEventListener('input', () => {
      renderOwnClassQuickButtonsFor(regOwnClassInput, regOwnClassQuickContainer);
    });
  }

  if (modalOwnClassInput) {
    modalOwnClassInput.addEventListener('input', () => {
      renderOwnClassQuickButtonsFor(modalOwnClassInput, modalOwnClassQuickContainer);
    });
  }

  // ============================================================================
  // 2B. ส่วนที่ 1: ระบบจัดการ "หมายเลขห้องที่ดูแล" (เช่น 421, 421/1 - กรอกเพิ่ม + ปุ่มเลือกด่วน)
  // ============================================================================
  async function fetchAvailableRoomsList() {
    const collected = new Set();

    try {
      const templateDoc = await getDoc(doc(db, "settings", "room_template"));
      if (templateDoc.exists() && templateDoc.data().rooms) {
        const rawRooms = templateDoc.data().rooms;
        if (Array.isArray(rawRooms)) {
          rawRooms.forEach(r => {
            const rawName = typeof r === 'string' ? r : (r?.name || r?.roomName || '');
            const clean = String(rawName).replace(/ห้อง\s*/g, '').trim();
            if (clean) collected.add(clean);
          });
        } else if (typeof rawRooms === 'object') {
          Object.entries(rawRooms).forEach(([key, r]) => {
            const rawName = typeof r === 'string' ? r : (r?.name || r?.roomName || key || '');
            const clean = String(rawName).replace(/ห้อง\s*/g, '').trim();
            if (clean) collected.add(clean);
          });
        }
      }
    } catch (_) {}

    try {
      const roomsSnap = await getDocs(collection(db, "rooms"));
      roomsSnap.forEach(d => {
        const data = d.data() || {};
        const clean = String(data.name || data.roomName || d.id || '').replace(/ห้อง\s*/g, '').trim();
        if (clean) collected.add(clean);
      });
    } catch (_) {}

    allAvailableRooms = Array.from(collected).sort((a, b) => {
      const numA = parseInt(a.match(/\d+/)?.[0] || '0', 10);
      const numB = parseInt(b.match(/\d+/)?.[0] || '0', 10);
      return numA !== numB ? numA - numB : a.localeCompare(b, 'th');
    });

    renderAllRoomSelectors();
  }

  function renderSelectedRoomChips(container, targetArray, onUpdateCallback) {
    if (!container) return;
    if (!targetArray.length) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = targetArray.map((roomNum, idx) => `
      <span class="room-chip">
        <span>ห้อง ${escapeHtml(roomNum)}</span>
        <i class="fa-solid fa-xmark remove-room-btn" data-remove-room-idx="${idx}" title="ลบห้องนี้"></i>
      </span>
    `).join('');

    container.querySelectorAll('.remove-room-btn').forEach(btn => {
      btn.onclick = () => {
        const idx = parseInt(btn.getAttribute('data-remove-room-idx'), 10);
        if (!isNaN(idx)) {
          targetArray.splice(idx, 1);
          onUpdateCallback();
        }
      };
    });
  }

  function renderQuickRoomButtons(container, targetArray, onUpdateCallback) {
    if (!container) return;

    if (allAvailableRooms.length === 0) {
      container.innerHTML = '<span style="font-size: 0.82rem; color: var(--textarea-read);">ยังไม่มีรายการหมายเลขห้องในระบบ</span>';
      return;
    }

    container.innerHTML = allAvailableRooms.map(roomNum => {
      const isSelected = targetArray.includes(roomNum);
      return `
        <button type="button" class="room-toggle-btn ${isSelected ? 'selected' : ''}" data-room="${escapeHtml(roomNum)}">
          ${isSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-door-closed"></i>'}
          <span>ห้อง ${escapeHtml(roomNum)}</span>
        </button>
      `;
    }).join('');

    container.querySelectorAll('.room-toggle-btn').forEach(btn => {
      btn.onclick = () => {
        const roomNum = btn.getAttribute('data-room');
        const index = targetArray.indexOf(roomNum);
        if (index > -1) {
          targetArray.splice(index, 1);
        } else {
          targetArray.push(roomNum);
        }
        onUpdateCallback();
      };
    });
  }

  function renderAllRoomSelectors() {
    renderSelectedRoomChips(regRoomChips, registerAssignedRooms, renderAllRoomSelectors);
    renderQuickRoomButtons(regAvailableChipsContainer, registerAssignedRooms, renderAllRoomSelectors);

    renderSelectedRoomChips(modalRoomChips, modalAssignedRooms, renderAllRoomSelectors);
    renderQuickRoomButtons(modalAvailableChipsContainer, modalAssignedRooms, renderAllRoomSelectors);
  }

  function bindAddRoomInput(inputEl, addBtnEl, targetArray) {
    if (!inputEl || !addBtnEl) return;

    const addRoomAction = () => {
      const val = String(inputEl.value || '').replace(/^ห้อง\s*/g, '').trim();
      if (!val) {
        inputEl.focus();
        return;
      }
      if (!targetArray.includes(val)) {
        targetArray.push(val);
        renderAllRoomSelectors();
      }
      inputEl.value = '';
      inputEl.focus();
    };

    addBtnEl.onclick = addRoomAction;
    inputEl.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addRoomAction();
      }
    };
  }

  bindAddRoomInput(regRoomInput, regAddRoomBtn, registerAssignedRooms);
  bindAddRoomInput(modalRoomInput, modalAddRoomBtn, modalAssignedRooms);

  // ============================================================================
  // 2C. ส่วนที่ 2: ระบบเชื่อมต่อ "ห้องเรียนที่ดูแล" (เช่น HIT-2/1 จาก intern_class_rooms)
  // ============================================================================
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
            department: String(data.department || '').trim()
          });
        }
      });
    } catch (err) {
      console.warn("Could not load intern_class_rooms:", err.message);
    }

    allAvailableClassRooms = Array.from(classRoomsMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'th', { numeric: true })
    );

    renderAllOwnClassSelectors();
    renderAllClassRoomButtonGrids();
  }

  function renderClassRoomButtons(container, targetArray, onToggleCallback) {
    if (!container) return;

    if (allAvailableClassRooms.length === 0) {
      container.innerHTML = '<span style="font-size: 0.82rem; color: var(--textarea-read);">ยังไม่มีรายการห้องเรียนในระบบ</span>';
      return;
    }

    container.innerHTML = allAvailableClassRooms.map(cr => {
      const isSelected = targetArray.some(item => item.id === cr.id || item.name === cr.name);
      return `
        <button type="button" class="room-toggle-btn ${isSelected ? 'selected' : ''}" data-cr-id="${escapeHtml(cr.id)}" data-cr-name="${escapeHtml(cr.name)}">
          ${isSelected ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-door-open"></i>'}
          <span>${escapeHtml(cr.name)}</span>
        </button>
      `;
    }).join('');

    container.querySelectorAll('.room-toggle-btn').forEach(btn => {
      btn.onclick = () => {
        const crId = btn.getAttribute('data-cr-id');
        const crName = btn.getAttribute('data-cr-name');
        const idx = targetArray.findIndex(item => item.id === crId || item.name === crName);
        if (idx > -1) {
          targetArray.splice(idx, 1);
        } else {
          targetArray.push({ id: crId, name: crName });
        }
        onToggleCallback();
      };
    });
  }

  function renderAllClassRoomButtonGrids() {
    renderClassRoomButtons(regClassRoomsContainer, registerManagedClassRooms, renderAllClassRoomButtonGrids);
    renderClassRoomButtons(modalClassRoomsContainer, modalManagedClassRooms, renderAllClassRoomButtonGrids);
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
      if (newPwdInput) {
        newPwdInput.value = '';
        newPwdInput.type = 'password';
      }
      if (confirmPwdInput) {
        confirmPwdInput.value = '';
        confirmPwdInput.type = 'password';
      }
      modal.querySelectorAll('[data-toggle-pwd] i').forEach(icon => {
        icon.className = 'fa-solid fa-eye';
      });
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

  // 📌 ตรวจสอบสิทธิ์ผู้ใช้งาน
  async function checkUserApproval(user, isEmailPasswordLogin = false) {
    try {
      await user.reload();

      if (isEmailPasswordLogin && !user.emailVerified) {
        const resend = await popupConfirm(
          `อีเมล "${user.email}" ยังไม่ได้กดยืนยันตัวตนผ่านลิงก์ในอีเมล!\n\n` +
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
          const ownClassStr = String(userData.ownClass || userData.classRoom || '').trim();
          const roomsArr = Array.isArray(userData.assignedRooms) 
            ? userData.assignedRooms 
            : (userData.assignedRooms ? [userData.assignedRooms] : []);

          const classRoomsArr = Array.isArray(userData.managedClassRooms)
            ? userData.managedClassRooms
            : [];

          // ซิงก์ห้องเรียนที่ดูแลเข้า intern_class_rooms เผื่อยังไม่ได้อัปเดตตอนรอการอนุมัติ
          if (classRoomsArr.length > 0) {
            if (allAvailableClassRooms.length === 0) await fetchAvailableClassRoomsList();
            await syncUserClassRoomsToFirestore(user.uid, displayName, classRoomsArr);
          }

          const ownClassText = ownClassStr ? `\nชั้นเรียนของตัวเอง: ${ownClassStr}` : '';
          const roomsText = roomsArr.length > 0 ? `ห้อง ${roomsArr.join(', ')}` : 'ไม่ได้ระบุ (ไม่มีห้องที่ดูแล)';
          const classRoomsText = classRoomsArr.length > 0 ? `\nห้องเรียนที่ดูแล: ${classRoomsArr.join(', ')}` : '';

          localStorage.setItem('isInspectorLoggedIn', 'true');
          localStorage.setItem('inspectorName', displayName);
          localStorage.setItem('userRole', userRole);
          localStorage.setItem('ownClass', ownClassStr);
          localStorage.setItem('assignedRooms', JSON.stringify(roomsArr));
          localStorage.setItem('managedClassRooms', JSON.stringify(classRoomsArr));
          localStorage.setItem('currentUserId', user.uid);
          if (userData.permissions) {
            localStorage.setItem('userPermissions', JSON.stringify(userData.permissions));
          }
          if (Array.isArray(userData.allowedServices)) {
            localStorage.setItem('allowedServices', JSON.stringify(userData.allowedServices));
          }

          const roleTitle = userRole === 'admin' ? 'ผู้ดูแลระบบ (Admin)' : 'ผู้ตรวจสอบ';
          await popupAlert(
            `ชื่อผู้ใช้: ${displayName}\nเข้าสู่ระบบในฐานะ: [${roleTitle}]${ownClassText}\nห้องที่รับผิดชอบ: ${roomsText}${classRoomsText}`,
            "เข้าสู่ระบบสำเร็จ!",
            "success"
          );

          const isSubPage = window.location.pathname.includes('/pages/');
          window.location.href = isSubPage ? '../index.html' : './index.html';
        } else {
          localStorage.setItem('isInspectorLoggedIn', 'false');
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('userRole');
          localStorage.removeItem('ownClass');
          localStorage.removeItem('assignedRooms');
          localStorage.removeItem('managedClassRooms');
          await signOut(auth).catch(() => {});
          showLoginError("บัญชีนี้ยืนยันอีเมลแล้ว แต่อยู่ระหว่างรอผู้ดูแลระบบอนุมัติสิทธิ์การใช้งาน");
        }
      } else {
        const savedDraftRaw = localStorage.getItem(`pending_reg_${user.uid}`);
        if (savedDraftRaw) {
          const draft = JSON.parse(savedDraftRaw);
          const draftOwnClass = String(draft.ownClass || '').trim();
          const draftRooms = Array.isArray(draft.assignedRooms) ? draft.assignedRooms : [];
          const draftClassRooms = Array.isArray(draft.managedClassRooms) ? draft.managedClassRooms : [];
          const draftClassRoomNames = draftClassRooms.map(c => typeof c === 'string' ? c : c.name).filter(Boolean);

          await setDoc(userDocRef, {
            uid: user.uid,
            name: draft.name,
            email: user.email,
            ownClass: draftOwnClass,
            assignedRooms: draftRooms,
            managedClassRooms: draftClassRoomNames,
            role: 'inspector',
            isApproved: false,
            emailVerified: true,
            createdAt: serverTimestamp()
          });

          if (draftClassRooms.length > 0) {
            if (allAvailableClassRooms.length === 0) await fetchAvailableClassRoomsList();
            await syncUserClassRoomsToFirestore(user.uid, draft.name, draftClassRooms);
          }

          localStorage.removeItem(`pending_reg_${user.uid}`);
          await signOut(auth).catch(() => {});

          const ownClassText = draftOwnClass ? `\nชั้นเรียนของตัวเอง: ${draftOwnClass}` : '';
          const roomsText = draftRooms.length > 0 ? `ห้อง ${draftRooms.join(', ')}` : 'ไม่ได้ระบุ';
          const classRoomsText = draftClassRoomNames.length > 0 ? `\nห้องเรียนที่ดูแล: ${draftClassRoomNames.join(', ')}` : '';
          await popupAlert(
            `ชื่อผู้ใช้: ${draft.name} (${user.email})${ownClassText}\n` +
            `ห้องที่รับผิดชอบ: ${roomsText}${classRoomsText}\n` +
            `สถานะ: [ผู้ตรวจสอบ - รออนุมัติสิทธิ์]\n\n` +
            `กรุณารอผู้ดูแลระบบอนุมัติสิทธิ์ก่อนเข้าใช้งาน`,
            "ยืนยันอีเมลจริงและส่งคำขอสมัครสำเร็จ!",
            "success"
          );
          return;
        }

        // กรณีเข้าครั้งแรกด้วย Google และยังไม่มีข้อมูลโปรไฟล์
        pendingGoogleUser = user;
        const cleanName = user.displayName ? user.displayName.replace(/^[A-Z0-9_]+/, '').trim() : '';
        document.getElementById('modalFullName').value = cleanName;
        if (modalOwnClassInput) modalOwnClassInput.value = '';
        modalAssignedRooms = [];
        modalManagedClassRooms = [];
        if (allAvailableRooms.length === 0) await fetchAvailableRoomsList();
        if (allAvailableClassRooms.length === 0) await fetchAvailableClassRoomsList();
        renderAllOwnClassSelectors();
        renderAllRoomSelectors();
        renderAllClassRoomButtonGrids();
        if (googleSetupModal) googleSetupModal.style.display = 'flex';
      }
    } catch (err) {
      console.error("Firestore Permission Error:", err);
      showLoginError("ไม่สามารถตรวจสอบสิทธิ์ได้ กรุณาตรวจสอบการเชื่อมต่อ");
    }
  }

  // 📌 ยืนยันข้อมูล Modal สำหรับ Google ครั้งแรก
  if (submitModalBtn) {
    submitModalBtn.onclick = async () => {
      const titleSelect = document.getElementById('modalTitle');
      const title = titleSelect ? titleSelect.value : '';
      const nameInput = document.getElementById('modalFullName').value.trim();
      const ownClassVal = modalOwnClassInput ? modalOwnClassInput.value.trim() : '';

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
      const selectedClassRoomNames = modalManagedClassRooms.map(c => c.name).filter(Boolean);
      const ownClassText = ownClassVal ? `\nชั้นเรียนของตัวเอง: ${ownClassVal}` : '';
      const roomsText = modalAssignedRooms.length > 0 ? `ห้อง ${modalAssignedRooms.join(', ')}` : 'ไม่ได้ระบุ';
      const classRoomsText = selectedClassRoomNames.length > 0 ? `\nห้องเรียนที่ดูแล: ${selectedClassRoomNames.join(', ')}` : '';

      try {
        if (existingUserToUpdate) {
          const userDocRef = doc(db, "users", existingUserToUpdate.uid);
          await updateDoc(userDocRef, {
            name: fullDisplayName,
            ownClass: ownClassVal,
            assignedRooms: modalAssignedRooms,
            managedClassRooms: selectedClassRoomNames
          });

          if (modalManagedClassRooms.length > 0) {
            await syncUserClassRoomsToFirestore(existingUserToUpdate.uid, fullDisplayName, modalManagedClassRooms);
          }

          if (googleSetupModal) googleSetupModal.style.display = 'none';
          await popupAlert(
            `ห้องที่รับผิดชอบ: ${roomsText}${ownClassText}${classRoomsText}\n\nระบบจะทำการเข้าสู่ระบบให้อัตโนมัติ`,
            "อัปเดตข้อมูลสำเร็จ!",
            "success"
          );

          const currentUser = auth.currentUser;
          existingUserToUpdate = null;
          if (modalOwnClassInput) modalOwnClassInput.value = '';
          modalAssignedRooms = [];
          modalManagedClassRooms = [];
          renderAllOwnClassSelectors();
          renderAllRoomSelectors();
          renderAllClassRoomButtonGrids();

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
            ownClass: ownClassVal,
            assignedRooms: modalAssignedRooms,
            managedClassRooms: selectedClassRoomNames,
            role: 'inspector',
            isApproved: false,
            emailVerified: true,
            createdAt: serverTimestamp()
          });

          if (modalManagedClassRooms.length > 0) {
            await syncUserClassRoomsToFirestore(pendingGoogleUser.uid, fullDisplayName, modalManagedClassRooms);
          }

          if (googleSetupModal) googleSetupModal.style.display = 'none';

          localStorage.setItem('isInspectorLoggedIn', 'false');
          localStorage.removeItem('inspectorName');
          localStorage.removeItem('userRole');
          localStorage.removeItem('ownClass');
          localStorage.removeItem('assignedRooms');
          localStorage.removeItem('managedClassRooms');
          await signOut(auth).catch(() => {});

          await popupAlert(
            `ชื่อผู้ใช้: ${fullDisplayName} (${pendingGoogleUser.email})${ownClassText}\nห้องที่รับผิดชอบ: ${roomsText}${classRoomsText}\nสถานะ: [ผู้ตรวจสอบ - รออนุมัติสิทธิ์]\n\nกรุณารอผู้ดูแลระบบอนุมัติสิทธิ์ก่อนเข้าใช้งาน`,
            "ส่งคำขอลงทะเบียนเรียบร้อยแล้ว!",
            "success"
          );
          pendingGoogleUser = null;
          if (modalOwnClassInput) modalOwnClassInput.value = '';
          modalAssignedRooms = [];
          modalManagedClassRooms = [];
          renderAllOwnClassSelectors();
          renderAllRoomSelectors();
          renderAllClassRoomButtonGrids();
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
  if (submitRegisterBtn) {
    submitRegisterBtn.onclick = async () => {
      if (regErrorMsg) regErrorMsg.style.display = 'none';
      const titleSelect = document.getElementById('regTitle');
      const title = titleSelect ? titleSelect.value : '';
      const nameInput = document.getElementById('regFullName').value.trim();
      const ownClassVal = regOwnClassInput ? regOwnClassInput.value.trim() : '';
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

        const userCredential = await createUserWithEmailAndPassword(auth, emailCheck.email, password);
        const user = userCredential.user;

        await updateProfile(user, { displayName: fullDisplayName }).catch(() => {});

        localStorage.setItem(`pending_reg_${user.uid}`, JSON.stringify({
          name: fullDisplayName,
          ownClass: ownClassVal,
          assignedRooms: [...registerAssignedRooms],
          managedClassRooms: [...registerManagedClassRooms]
        }));

        if (registerManagedClassRooms.length > 0) {
          await syncUserClassRoomsToFirestore(user.uid, fullDisplayName, registerManagedClassRooms);
        }

        auth.languageCode = 'th';
        await sendEmailVerification(user);
        await signOut(auth).catch(() => {});

        await popupAlert(
          `ระบบได้ส่งลิงก์ยืนยันตัวตนไปที่อีเมล:\n${emailCheck.email}\n\n` +
          `ขั้นตอนถัดไป:\n` +
          `1. เปิดอีเมลของคุณแล้วกดลิงก์ยืนยันตัวตน\n` +
          `2. กลับมาเข้าสู่ระบบอีกครั้งเพื่อส่งคำขออนุมัติให้ผู้ดูแลระบบ`,
          "ขั้นตอนที่ 1/2: กรุณายืนยันอีเมลจริงของคุณ!",
          "info"
        );

        if (titleSelect) titleSelect.value = '';
        document.getElementById('regFullName').value = '';
        if (regOwnClassInput) regOwnClassInput.value = '';
        document.getElementById('regEmail').value = '';
        document.getElementById('regPassword').value = '';
        if (regRoomInput) regRoomInput.value = '';
        registerAssignedRooms = [];
        registerManagedClassRooms = [];
        renderAllOwnClassSelectors();
        renderAllRoomSelectors();
        renderAllClassRoomButtonGrids();

        switchAuthTab('login');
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

  // Login / Register ด้วย Google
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
  fetchAvailableClassRoomsList();
});