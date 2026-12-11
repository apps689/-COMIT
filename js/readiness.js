// 📌 ดึงการเชื่อมต่อ Firebase เฉพาะของโรงเรียนประจำโดเมนนี้จาก firebase-config.js
import * as fbConfig from "./firebase-config.js";
import { 
  onAuthStateChanged 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { 
  collection, 
  doc, 
  getDoc,
  setDoc, 
  getDocs, 
  deleteDoc, 
  query, 
  where,
  orderBy, 
  serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const { db, auth } = fbConfig;
const SCHOOL_INFO = fbConfig.SCHOOL_INFO || null;
const COLLECTION_NAME = "readiness_reports";

// -------------------------------------------------------------
// Custom Dialog Helper (ใช้ป็อปอัพแทน alert / confirm)
// -------------------------------------------------------------
function showRdPopup(options) {
  if (typeof window.showReadinessDialog === 'function') {
    return window.showReadinessDialog(options);
  }
  if (options?.isConfirm) {
    return Promise.resolve(window.confirm(`${options.title || ''}\n${options.message || ''}`));
  }
  window.alert(`${options.title || ''}\n${options.message || ''}`);
  return Promise.resolve(true);
}

function isImpersonatingMode() {
  return localStorage.getItem('isImpersonating') === 'true' ||
         sessionStorage.getItem('isImpersonating') === 'true' ||
         Boolean(localStorage.getItem('impersonatedUserId')) ||
         document.body.classList.contains('is-impersonating');
}

function blockImpersonationWrite(actionLabel = "บันทึก แก้ไข หรือลบข้อมูล") {
  if (!isImpersonatingMode()) return false;
  const targetName = localStorage.getItem('inspectorName') || 'ผู้ใช้งาน';
  showRdPopup({
    title: 'โหมดดูอย่างเดียว',
    message: `กำลังทดสอบสิทธิ์ในฐานะ: ${targetName}\nไม่สามารถ${actionLabel}ในบัญชีนี้ได้`,
    type: 'lock'
  });
  return true;
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
        if (backup.assignedRooms !== undefined) {
          localStorage.setItem('assignedRooms', typeof backup.assignedRooms === 'string' ? backup.assignedRooms : JSON.stringify(backup.assignedRooms));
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

  if (auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, "users", auth.currentUser.uid));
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
    } catch (err) {}
  } else {
    localStorage.setItem('userRole', 'admin');
    localStorage.setItem('isApproved', 'true');
  }

  localStorage.setItem('isInspectorLoggedIn', 'true');
  localStorage.removeItem('isImpersonating');
  sessionStorage.removeItem('isImpersonating');
  localStorage.removeItem('impersonatedUserId');
  localStorage.removeItem('adminBackupSession');

  window.location.href = 'admin.html';
}

// สร้างและอัปเดตแถบแจ้งเตือนสีม่วงด้านบนสุดตามแบบมาตรฐานทุกหน้า
function ensureImpersonationBanner() {
  const existingBanner = document.getElementById('impersonationBanner') || document.querySelector('.impersonation-banner');
  const impActive = isImpersonatingMode();

  // ล็อก/ปลดล็อกช่องกรอกข้อมูลในกระดาษตามโหมด
  document.querySelectorAll('#printableDoc input').forEach(inp => {
    inp.readOnly = impActive;
  });

  if (!impActive) {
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
  banner.className = 'impersonation-banner no-print';
  banner.style.cssText = `
    background: linear-gradient(90deg, #6b21a8 0%, #7e22ce 50%, #9333ea 100%);
    color: #ffffff;
    padding: 8px 20px;
    font-size: 0.9rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-shrink: 0;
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

document.addEventListener('DOMContentLoaded', () => {
  let currentRecordId = null;
  let isAuthReadyChecked = false;
  let authGraceTimer = null;

  ensureImpersonationBanner();

  if (SCHOOL_INFO?.name) {
    document.title = `แบบตรวจความพร้อมห้องเรียน - ${SCHOOL_INFO.name}`;
    const schoolNameDisplay = document.getElementById('schoolNameDisplay');
    if (schoolNameDisplay) {
      schoolNameDisplay.textContent = SCHOOL_INFO.name;
    }
  }

  function getUserPermissions() {
    try {
      const raw = localStorage.getItem('userPermissions');
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function isAdminUser() {
    return localStorage.getItem('userRole') === 'admin';
  }

  function isUserLoggedIn() {
    return Boolean(auth.currentUser) ||
           localStorage.getItem('isInspectorLoggedIn') === 'true' ||
           isImpersonatingMode();
  }

  function canSaveReadiness() {
    if (isAdminUser()) return true;
    const perms = getUserPermissions();
    if (typeof perms.canSaveReadiness === 'boolean') return perms.canSaveReadiness === true;
    return true;
  }

  function canViewReadinessHistory() {
    if (isAdminUser()) return true;
    const perms = getUserPermissions();
    if (typeof perms.canViewReadinessHistory === 'boolean') return perms.canViewReadinessHistory === true;
    return true;
  }

  function canDeleteReadiness() {
    if (isAdminUser()) return true;
    const perms = getUserPermissions();
    if (typeof perms.canDeleteReadiness === 'boolean') return perms.canDeleteReadiness === true;
    return false;
  }

  function applyReadinessPermissionsUI() {
    ensureImpersonationBanner();

    const saveBtn = document.getElementById('saveBtn');
    const historyBtn = document.getElementById('historyBtn');
    const printBtn = document.getElementById('printBtn');
    const addCustomRowBtn = document.getElementById('addCustomRowBtn');

    if (saveBtn) saveBtn.style.display = canSaveReadiness() ? '' : 'none';
    if (addCustomRowBtn) addCustomRowBtn.style.display = canSaveReadiness() ? 'inline-flex' : 'none';
    if (historyBtn) historyBtn.style.display = canViewReadinessHistory() ? '' : 'none';
    if (printBtn) printBtn.style.display = canViewReadinessHistory() ? '' : 'none';
    updateDeleteButtonVisibility();
  }

  function getInspectorName() {
    const rawName = localStorage.getItem('inspectorName') || '';
    return rawName.replace(/\.+$/, '').trim();
  }

  function getAssignedRooms() {
    try {
      const rooms = JSON.parse(localStorage.getItem('assignedRooms') || '[]');
      return Array.isArray(rooms) ? rooms : [];
    } catch (e) {
      return [];
    }
  }

  function updateDeleteButtonVisibility() {
    const deleteBtn = document.getElementById('deleteCurrentBtn');
    if (deleteBtn) {
      deleteBtn.style.display = (currentRecordId && isUserLoggedIn() && canDeleteReadiness()) ? 'inline-block' : 'none';
    }
  }

  function updateNameMirror() {
    const sigInput = document.getElementById('signatureInput');
    const mirror = document.getElementById('nameMirror');
    if (sigInput && mirror) {
      mirror.textContent = (sigInput.value || '').trim();
    }
  }

  function bindRowCalculation(row) {
    if (!row || row.dataset.calcBound === 'true') return;
    row.dataset.calcBound = 'true';

    const qtyInput = row.querySelector('.item-qty');
    const usableInput = row.querySelector('.item-usable');
    const damagedInput = row.querySelector('.item-damaged');

    function calculateDamaged() {
      const qty = parseInt(qtyInput.value, 10) || 0;
      const usable = parseInt(usableInput.value, 10) || 0;
      if (qtyInput.value !== '' && usableInput.value !== '') {
        damagedInput.value = Math.max(0, qty - usable);
      }
    }

    if (qtyInput && usableInput && damagedInput) {
      qtyInput.addEventListener('input', calculateDamaged);
      usableInput.addEventListener('input', calculateDamaged);
    }
  }

  function reindexTableRows() {
    const allRows = document.querySelectorAll('.doc-table tbody tr');
    allRows.forEach((tr, idx) => {
      const firstCell = tr.querySelector('td:first-child');
      if (firstCell) {
        firstCell.textContent = String(idx + 1);
      }
    });

    const extraRangeLabel = document.getElementById('extraItemsRangeLabel');
    if (extraRangeLabel) {
      extraRangeLabel.textContent = `อื่น ๆที่ไม่อยู่ในรายการที่ 1-${allRows.length}`;
    }
  }

  function appendCustomRow(itemData = {}) {
    const tbody = document.querySelector('.doc-table tbody');
    if (!tbody) return null;

    const nextNum = tbody.querySelectorAll('tr').length + 1;
    const tr = document.createElement('tr');
    tr.className = 'custom-extra-row';
    const roAttr = isImpersonatingMode() ? 'readonly' : '';

    tr.innerHTML = `
      <td>${nextNum}</td>
      <td class="col-item" style="padding: 2px 4px;">
        <div style="display: flex; align-items: center; gap: 4px;">
          <input type="text" ${roAttr} class="input-doc input-doc-text item-name" placeholder="ระบุรายการที่ ${nextNum}..." style="text-align: left; width: 100%;">
          <button type="button" class="no-print btn-remove-custom-row" title="ลบรายการนี้" style="background: none; border: none; color: #e53e3e; font-size: 1rem; font-weight: bold; cursor: pointer; padding: 0 4px; line-height: 1;">&times;</button>
        </div>
      </td>
      <td><input type="number" min="0" ${roAttr} class="input-doc item-qty"></td>
      <td><input type="number" min="0" ${roAttr} class="input-doc item-usable"></td>
      <td><input type="number" min="0" ${roAttr} class="input-doc item-damaged"></td>
      <td><input type="text" ${roAttr} class="input-doc input-doc-text item-remark"></td>
    `;

    const nameInput = tr.querySelector('.item-name');
    const qtyInput = tr.querySelector('.item-qty');
    const usableInput = tr.querySelector('.item-usable');
    const damagedInput = tr.querySelector('.item-damaged');
    const remarkInput = tr.querySelector('.item-remark');

    if (itemData.name) nameInput.value = itemData.name;
    if (itemData.qty !== undefined) qtyInput.value = itemData.qty;
    if (itemData.usable !== undefined) usableInput.value = itemData.usable;
    if (itemData.damaged !== undefined) damagedInput.value = itemData.damaged;
    if (itemData.remark !== undefined) remarkInput.value = itemData.remark;

    tr.querySelector('.btn-remove-custom-row')?.addEventListener('click', () => {
      if (blockImpersonationWrite("ลบรายการในแบบตรวจ")) return;
      tr.remove();
      reindexTableRows();
    });

    tbody.appendChild(tr);
    bindRowCalculation(tr);
    reindexTableRows();

    return tr;
  }

  async function loadGlobalConfigToForm() {
    try {
      const configDocRef = doc(db, "settings", "global_config");
      const docSnap = await getDoc(configDocRef);

      const termInput = document.getElementById('termInput');
      const yearInput = document.getElementById('yearInput');

      if (docSnap.exists()) {
        const data = docSnap.data();
        if (termInput && !termInput.value) termInput.value = data.term || "1";
        if (yearInput && !yearInput.value) yearInput.value = data.year || (new Date().getFullYear() + 543);
      } else {
        if (termInput && !termInput.value) termInput.value = "1";
        if (yearInput && !yearInput.value) yearInput.value = new Date().getFullYear() + 543;
      }
    } catch (err) {
      console.warn("Could not load global config, using defaults:", err);
      const termInput = document.getElementById('termInput');
      const yearInput = document.getElementById('yearInput');
      if (termInput && !termInput.value) termInput.value = "1";
      if (yearInput && !yearInput.value) yearInput.value = new Date().getFullYear() + 543;
    }
  }

  async function setupAutoRoomSelection() {
    const roomInput = document.getElementById('roomNoInput');
    if (!roomInput) return;

    const inspectorName = getInspectorName();
    let myAssignedRooms = getAssignedRooms();

    try {
      const templateDoc = await getDoc(doc(db, "settings", "room_template"));
      let masterRoomNames = [];
      if (templateDoc.exists() && templateDoc.data().rooms) {
        const roomsObj = templateDoc.data().rooms;
        masterRoomNames = Object.values(roomsObj).map(r => (r.name || '').replace(/^ห้อง\s*/, '').trim());
      }

      if (isUserLoggedIn()) {
        let userData = null;
        const targetUid = isImpersonatingMode() ? localStorage.getItem('impersonatedUserId') : auth.currentUser?.uid;

        if (targetUid) {
          const userDocSnap = await getDoc(doc(db, "users", targetUid));
          if (userDocSnap.exists()) {
            userData = userDocSnap.data();
          }
        }

        if (!userData && inspectorName) {
          const userQ = query(collection(db, "users"), where("name", "==", inspectorName));
          const userSnap = await getDocs(userQ);
          if (!userSnap.empty) {
            userData = userSnap.docs[0].data();
          }
        }

        if (userData) {
          if (userData.permissions && typeof userData.permissions === 'object') {
            localStorage.setItem('userPermissions', JSON.stringify(userData.permissions));
            applyReadinessPermissionsUI();
          }
          if (Array.isArray(userData.assignedRooms)) {
            myAssignedRooms = userData.assignedRooms.map(r => String(r).replace(/^ห้อง\s*/, '').trim());
            localStorage.setItem('assignedRooms', JSON.stringify(myAssignedRooms));
          }
        }
      }

      let validRooms = myAssignedRooms;
      if (masterRoomNames.length > 0) {
        validRooms = myAssignedRooms.filter(room => masterRoomNames.includes(String(room).trim()));
      }

      const oldSelect = document.getElementById('autoRoomSelect');
      if (oldSelect) oldSelect.remove();

      if (validRooms.length === 0) {
        roomInput.value = '';
        return;
      }

      if (validRooms.length === 1) {
        roomInput.value = validRooms[0];
        return;
      }

      const roomSelect = document.createElement('select');
      roomSelect.id = 'autoRoomSelect';
      roomSelect.className = 'no-print';
      roomSelect.style.cssText = `
        margin-left: 6px;
        padding: 4px 8px;
        border-radius: 6px;
        border: 1px solid #cbd5e0;
        background: #edf2f7;
        color: #2d3748;
        font-family: 'Kanit', sans-serif;
        font-size: 0.88rem;
        cursor: pointer;
        vertical-align: middle;
      `;

      let optionsHtml = `<option value="">-- เลือกห้องรับผิดชอบ --</option>`;
      validRooms.forEach(room => {
        optionsHtml += `<option value="${room}">ห้อง ${room}</option>`;
      });
      roomSelect.innerHTML = optionsHtml;

      roomSelect.addEventListener('change', (e) => {
        if (e.target.value) {
          roomInput.value = e.target.value;
        }
      });

      roomInput.parentNode.insertBefore(roomSelect, roomInput.nextSibling);

      if (!roomInput.value && validRooms.length > 0) {
        roomInput.value = validRooms[0];
        roomSelect.value = validRooms[0];
      }

    } catch (err) {
      console.warn("Auto room selection setup error:", err);
    }
  }

  function clearForm() {
    currentRecordId = null;
    document.getElementById('roomNoInput').value = '';
    document.getElementById('extraInput1').value = '';
    document.getElementById('extraInput2').value = '';
    document.getElementById('extraInput3').value = '';
    document.getElementById('suggestionInput1').value = '';
    document.getElementById('suggestionInput2').value = '';

    setDefaultDatesAndSignature();
    loadGlobalConfigToForm();
    setupAutoRoomSelection();

    document.querySelectorAll('.doc-table tbody tr.custom-extra-row').forEach(tr => tr.remove());
    reindexTableRows();

    const rows = document.querySelectorAll('.doc-table tbody tr');
    rows.forEach(row => {
      row.querySelector('.item-qty').value = '';
      row.querySelector('.item-usable').value = '';
      row.querySelector('.item-damaged').value = '';
      row.querySelector('.item-remark').value = '';
    });

    updateDeleteButtonVisibility();
  }

  function setDefaultDatesAndSignature() {
    const dateInput = document.getElementById('dateInput');
    if (dateInput && !dateInput.value) {
      const now = new Date();
      const day = String(now.getDate()).padStart(2, '0');
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const yearBE = now.getFullYear() + 543;
      dateInput.value = `${day}/${month}/${yearBE}`;
    }

    const signatureInput = document.getElementById('signatureInput');
    if (signatureInput) {
      const inspectorName = getInspectorName();
      if (inspectorName) {
        signatureInput.value = inspectorName;
      }
      updateNameMirror();
    }
  }

  async function saveFormData(showAlert = false) {
    if (blockImpersonationWrite("บันทึกหรือแก้ไขแบบตรวจความพร้อม")) {
      return false;
    }

    if (!isUserLoggedIn()) {
      if (showAlert) {
        await showRdPopup({
          title: 'ยังไม่ได้เข้าสู่ระบบ',
          message: 'เครื่องนี้ยังไม่ได้เข้าสู่ระบบ (หรือเซสชันหมดอายุ)\nกรุณาเข้าสู่ระบบก่อน เพื่อให้ข้อมูลซิงก์ไปยังเครื่องอื่นๆ บน Cloud Firestore ครับ',
          type: 'warning'
        });
      }
      return false;
    }

    if (!canSaveReadiness()) {
      if (showAlert) {
        await showRdPopup({
          title: 'ไม่มีสิทธิ์เข้าถึง',
          message: 'บัญชีของคุณไม่ได้รับสิทธิ์ในการบันทึกหรือแก้ไขแบบตรวจความพร้อม',
          type: 'warning'
        });
      }
      return false;
    }

    const roomNo = document.getElementById('roomNoInput')?.value.trim();
    if (!roomNo) {
      if (showAlert) {
        await showRdPopup({
          title: 'ข้อมูลไม่ครบถ้วน',
          message: 'กรุณากรอก "หมายเลขห้อง" ก่อนทำการบันทึกครับ',
          type: 'warning'
        });
      }
      return false;
    }

    const inspectorName = getInspectorName() || 'ผู้ใช้งานระบบ';
    const id = currentRecordId || 'readiness_' + Date.now();

    const itemsData = [];
    const rows = document.querySelectorAll('.doc-table tbody tr');
    rows.forEach((row, index) => {
      const isCustom = row.classList.contains('custom-extra-row') || index >= 12;
      const itemName = isCustom
        ? (row.querySelector('.item-name')?.value.trim() || '')
        : (row.querySelector('.col-item')?.textContent.trim() || '');

      itemsData.push({
        name: itemName,
        isCustom: isCustom,
        qty: row.querySelector('.item-qty')?.value || '',
        usable: row.querySelector('.item-usable')?.value || '',
        damaged: row.querySelector('.item-damaged')?.value || '',
        remark: row.querySelector('.item-remark')?.value || ''
      });
    });

    const formData = {
      id: id,
      updatedAt: new Date().toLocaleString('th-TH'),
      timestamp: serverTimestamp(),
      createdBy: inspectorName,
      createdByUid: auth.currentUser?.uid || null,
      term: document.getElementById('termInput')?.value || '',
      year: document.getElementById('yearInput')?.value || '',
      roomNo: roomNo,
      extra1: document.getElementById('extraInput1')?.value || '',
      extra2: document.getElementById('extraInput2')?.value || '',
      extra3: document.getElementById('extraInput3')?.value || '',
      suggestion1: document.getElementById('suggestionInput1')?.value || '',
      suggestion2: document.getElementById('suggestionInput2')?.value || '',
      signature: document.getElementById('signatureInput')?.value || inspectorName,
      date: document.getElementById('dateInput')?.value || '',
      items: itemsData
    };

    try {
      await setDoc(doc(db, COLLECTION_NAME, id), formData);
      currentRecordId = id;
      updateDeleteButtonVisibility();

      if (showAlert) {
        await showRdPopup({
          title: 'บันทึกสำเร็จ',
          message: `บันทึกข้อมูลห้อง ${roomNo} ลงใน Firebase Cloud เรียบร้อยแล้ว!`,
          type: 'success'
        });
      }
      return true;
    } catch (error) {
      console.error("Firebase Save Error:", error);
      if (showAlert) {
        await showRdPopup({
          title: 'เกิดข้อผิดพลาด',
          message: "เกิดข้อผิดพลาดในการส่งข้อมูลขึ้น Firebase:\n" + error.message,
          type: 'danger'
        });
      }
      return false;
    }
  }

  function renderHistoryItemsHtml(docsArray) {
    const allowEdit = canSaveReadiness() && !isImpersonatingMode();
    const allowDelete = canDeleteReadiness() && !isImpersonatingMode();

    return docsArray.map(r => `
      <div class="history-item">
        <div>
          <strong style="color:#2d3748; font-size:1rem;">ห้อง: ${r.roomNo}</strong>
          <div style="font-size:0.8rem; color:#718096;">ผู้บันทึก: ${r.createdBy || 'ไม่ระบุ'} | บันทึกเมื่อ: ${r.updatedAt || ''}</div>
        </div>
        <div>
          <button class="btn-action-sm btn-load" onclick="window.loadRecordData('${r.id}')">${allowEdit ? 'เปิดดู/แก้ไข' : 'เปิดดู'}</button>
          ${allowDelete ? `<button class="btn-action-sm btn-delete-sm" onclick="window.deleteRecordData('${r.id}')">ลบ</button>` : ''}
        </div>
      </div>
    `).join('');
  }

  async function renderHistoryModal() {
    if (!isUserLoggedIn()) {
      await showRdPopup({
        title: 'ยังไม่ได้เข้าสู่ระบบ',
        message: 'กรุณาเข้าสู่ระบบก่อน เพื่อเรียกดูรายการประวัติที่บันทึกไว้',
        type: 'warning'
      });
      return;
    }

    if (!canViewReadinessHistory()) {
      await showRdPopup({
        title: 'ไม่มีสิทธิ์เข้าถึง',
        message: 'บัญชีของคุณไม่ได้รับสิทธิ์ดูรายการประวัติการบันทึก',
        type: 'warning'
      });
      return;
    }

    const inspectorName = getInspectorName();
    const historyListContainer = document.getElementById('historyList');
    historyListContainer.innerHTML = '<div style="text-align:center; color:#a0aec0; padding:20px;"><i class="fa-solid fa-spinner fa-spin"></i> กำลังโหลดข้อมูลจาก Cloud...</div>';
    document.getElementById('historyModal').style.display = 'flex';

    try {
      const q = query(
        collection(db, COLLECTION_NAME), 
        where("createdBy", "==", inspectorName),
        orderBy("timestamp", "desc")
      );
      const querySnapshot = await getDocs(q);

      if (querySnapshot.empty) {
        historyListContainer.innerHTML = `<div style="text-align:center; color:#a0aec0; padding:20px;">ยังไม่มีข้อมูลที่บันทึกไว้สำหรับผู้ใช้ <strong>${inspectorName}</strong></div>`;
        return;
      }

      const docsData = querySnapshot.docs.map(d => d.data());
      historyListContainer.innerHTML = renderHistoryItemsHtml(docsData);
      window.loadedRecordsCache = docsData;
    } catch (error) {
      console.error("Error fetching history:", error);
      try {
        const fallbackQ = query(collection(db, COLLECTION_NAME), where("createdBy", "==", inspectorName));
        const fallbackSnap = await getDocs(fallbackQ);
        const docsData = fallbackSnap.docs.map(d => d.data());

        if (docsData.length === 0) {
          historyListContainer.innerHTML = `<div style="text-align:center; color:#a0aec0; padding:20px;">ยังไม่มีข้อมูลที่บันทึกไว้สำหรับผู้ใช้ <strong>${inspectorName}</strong></div>`;
          return;
        }

        historyListContainer.innerHTML = renderHistoryItemsHtml(docsData);
        window.loadedRecordsCache = docsData;
      } catch (e) {
        historyListContainer.innerHTML = '<div style="text-align:center; color:#e53e3e; padding:20px;">ไม่สามารถดึงข้อมูลประวัติได้</div>';
      }
    }
  }

  window.loadRecordData = function(id) {
    const records = window.loadedRecordsCache || [];
    const data = records.find(r => r.id === id);
    if (!data) return;

    currentRecordId = data.id;
    if (data.term) document.getElementById('termInput').value = data.term;
    if (data.year) document.getElementById('yearInput').value = data.year;
    if (data.roomNo) {
      document.getElementById('roomNoInput').value = data.roomNo;
      const roomSelect = document.getElementById('autoRoomSelect');
      if (roomSelect) roomSelect.value = data.roomNo;
    }
    if (data.extra1) document.getElementById('extraInput1').value = data.extra1;
    if (data.extra2) document.getElementById('extraInput2').value = data.extra2;
    if (data.extra3) document.getElementById('extraInput3').value = data.extra3;
    if (data.suggestion1) document.getElementById('suggestionInput1').value = data.suggestion1;
    if (data.suggestion2) document.getElementById('suggestionInput2').value = data.suggestion2;
    if (data.signature) {
      document.getElementById('signatureInput').value = data.signature;
      updateNameMirror();
    }
    if (data.date) document.getElementById('dateInput').value = data.date;

    document.querySelectorAll('.doc-table tbody tr.custom-extra-row').forEach(tr => tr.remove());

    if (data.items && Array.isArray(data.items)) {
      const baseRows = document.querySelectorAll('.doc-table tbody tr');
      data.items.forEach((item, index) => {
        if (index < baseRows.length) {
          baseRows[index].querySelector('.item-qty').value = item.qty || '';
          baseRows[index].querySelector('.item-usable').value = item.usable || '';
          baseRows[index].querySelector('.item-damaged').value = item.damaged || '';
          baseRows[index].querySelector('.item-remark').value = item.remark || '';
        } else {
          appendCustomRow(item);
        }
      });
    }

    reindexTableRows();
    updateDeleteButtonVisibility();
    ensureImpersonationBanner();
    document.getElementById('historyModal').style.display = 'none';
  };

  window.deleteRecordData = async function(id) {
    if (blockImpersonationWrite("ลบรายการแบบตรวจ")) {
      return;
    }

    if (!isUserLoggedIn()) {
      await showRdPopup({
        title: 'ยังไม่ได้เข้าสู่ระบบ',
        message: 'กรุณาเข้าสู่ระบบก่อนทำรายการลบ',
        type: 'warning'
      });
      return;
    }

    if (!canDeleteReadiness()) {
      await showRdPopup({
        title: 'ไม่มีสิทธิ์เข้าถึง',
        message: 'บัญชีของคุณไม่ได้รับสิทธิ์ในการลบรายการแบบตรวจ',
        type: 'warning'
      });
      return;
    }

    const confirmed = await showRdPopup({
      title: 'ยืนยันการลบข้อมูล',
      message: 'คุณต้องการลบแบบตรวจรายการนี้จากระบบใช่หรือไม่?',
      type: 'danger',
      isConfirm: true,
      confirmText: 'ลบรายการนี้',
      cancelText: 'ยกเลิก'
    });

    if (confirmed) {
      try {
        await deleteDoc(doc(db, COLLECTION_NAME, id));
        if (currentRecordId === id) clearForm();
        await showRdPopup({
          title: 'ลบสำเร็จ',
          message: 'ลบข้อมูลเรียบร้อยแล้ว',
          type: 'success'
        });
        renderHistoryModal();
      } catch (error) {
        console.error("Delete Error:", error);
        await showRdPopup({
          title: 'เกิดข้อผิดพลาด',
          message: 'ไม่สามารถลบรายการได้: ' + error.message,
          type: 'danger'
        });
      }
    }
  };

  setDefaultDatesAndSignature();
  applyReadinessPermissionsUI();

  onAuthStateChanged(auth, async (user) => {
    // รอให้ Firebase Auth โหลดสถานะจาก IndexedDB เสร็จก่อน ไม่ชิงล้างสถานะตอนเปิดพรีวิวในหน้าลิงก์/แท็บใหม่
    if (!isAuthReadyChecked && typeof auth.authStateReady === 'function') {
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

    if (user || isImpersonatingMode()) {
      if (user) {
        localStorage.setItem('isInspectorLoggedIn', 'true');
      }
      loadGlobalConfigToForm();
      setupAutoRoomSelection();
      applyReadinessPermissionsUI();
    } else {
      // กรณีเปิดแท็บใหม่และยังมีเซสชันเดิมใน localStorage ให้รอดูจังหวะซิงก์สั้นๆ ก่อนเคลียร์
      if (localStorage.getItem('isInspectorLoggedIn') === 'true') {
        authGraceTimer = setTimeout(() => {
          if (!auth.currentUser && !isImpersonatingMode()) {
            localStorage.setItem('isInspectorLoggedIn', 'false');
            applyReadinessPermissionsUI();
          }
        }, 3000);
      } else {
        localStorage.setItem('isInspectorLoggedIn', 'false');
      }
      loadGlobalConfigToForm();
      setupAutoRoomSelection();
      applyReadinessPermissionsUI();
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === 'isImpersonating' || e.key === 'inspectorName' || e.key === 'userRole') {
      ensureImpersonationBanner();
      applyReadinessPermissionsUI();
    }
  });

  const signatureInput = document.getElementById('signatureInput');
  if (signatureInput) {
    signatureInput.addEventListener('input', updateNameMirror);
  }

  document.querySelectorAll('.doc-table tbody tr').forEach(row => {
    bindRowCalculation(row);
  });

  document.getElementById('addCustomRowBtn')?.addEventListener('click', () => {
    if (blockImpersonationWrite("เพิ่มรายการในแบบตรวจ")) return;
    const newRow = appendCustomRow();
    newRow?.querySelector('.item-name')?.focus();
  });

  document.getElementById('saveBtn')?.addEventListener('click', () => saveFormData(true));
  document.getElementById('historyBtn')?.addEventListener('click', renderHistoryModal);
  document.getElementById('closeModalBtn')?.addEventListener('click', () => {
    document.getElementById('historyModal').style.display = 'none';
  });

  document.getElementById('deleteCurrentBtn')?.addEventListener('click', () => {
    if (currentRecordId) window.deleteRecordData(currentRecordId);
  });

  document.getElementById('newFormBtn')?.addEventListener('click', async () => {
    if (blockImpersonationWrite("สร้างใบตรวจใหม่")) return;
    const confirmed = await showRdPopup({
      title: 'เขียนใบใหม่',
      message: 'ต้องการล้างหน้าจอเพื่อกรอกแบบฟอร์มห้องใหม่ใช่หรือไม่?',
      type: 'warning',
      isConfirm: true,
      confirmText: 'ล้างหน้าจอ',
      cancelText: 'ยกเลิก'
    });
    if (confirmed) clearForm();
  });

  document.getElementById('printBtn')?.addEventListener('click', async () => {
    if (!canViewReadinessHistory()) {
      await showRdPopup({
        title: 'ไม่มีสิทธิ์เข้าถึง',
        message: 'บัญชีของคุณไม่ได้รับสิทธิ์ในการพิมพ์เอกสาร',
        type: 'warning'
      });
      return;
    }

    const roomNo = document.getElementById('roomNoInput')?.value.trim();
    if (!roomNo) {
      await showRdPopup({
        title: 'ข้อมูลไม่ครบถ้วน',
        message: 'กรุณากรอก "หมายเลขห้อง" ก่อนทำการพิมพ์เอกสารครับ',
        type: 'warning'
      });
      return;
    }

    if (isUserLoggedIn() && canSaveReadiness() && !isImpersonatingMode()) {
      await saveFormData(false);
    }
    window.print();
  });
});