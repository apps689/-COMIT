import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { doc, onSnapshot, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const DOC_REF = doc(db, "settings", "esp32_teacher_control");
const OFFLINE_TIMEOUT_MS = 12000; // ตรวจจับขาดการติดต่อภายใน 12 วินาที (เฉพาะในเวลาทำการ)

// ช่วงเวลาทำการปกติ: เริ่มคาบแรก 08:30 น. ถึงสิ้นสุดคาบสุดท้าย 16:30 น. (จันทร์ - ศุกร์)
const ACTIVE_START_MIN = 8 * 60 + 30;  // 08:30 น.
const ACTIVE_END_MIN   = 16 * 60 + 30; // 16:30 น.

// โครงสร้างคาบเรียนมาตรฐาน (เข้าแถว + คาบที่ 1 - 8)
const PERIODS = [
  { id: 0, label: "กิจกรรมเข้าแถว", timeText: "08:01-08:30", startMin: 8 * 60 + 1,  endMin: 8 * 60 + 30 },
  { id: 1, label: "คาบที่ 1",       timeText: "08:30-09:30", startMin: 8 * 60 + 30, endMin: 9 * 60 + 30 },
  { id: 2, label: "คาบที่ 2",       timeText: "09:30-10:30", startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 },
  { id: 3, label: "คาบที่ 3",       timeText: "10:30-11:30", startMin: 10 * 60 + 30, endMin: 11 * 60 + 30 },
  { id: 4, label: "คาบที่ 4",       timeText: "11:30-12:30", startMin: 11 * 60 + 30, endMin: 12 * 60 + 30 },
  { id: 5, label: "คาบที่ 5",       timeText: "12:30-13:30", startMin: 12 * 60 + 30, endMin: 13 * 60 + 30 },
  { id: 6, label: "คาบที่ 6",       timeText: "13:30-14:30", startMin: 13 * 60 + 30, endMin: 14 * 60 + 30 },
  { id: 7, label: "คาบที่ 7",       timeText: "14:30-15:30", startMin: 14 * 60 + 30, endMin: 15 * 60 + 30 },
  { id: 8, label: "คาบที่ 8",       timeText: "15:30-16:30", startMin: 15 * 60 + 30, endMin: 16 * 60 + 30 }
];

const DAYS = [
  { key: "mon", label: "วันจันทร์" },
  { key: "tue", label: "วันอังคาร" },
  { key: "wed", label: "วันพุธ" },
  { key: "thu", label: "วันพฤหัสบดี" },
  { key: "fri", label: "วันศุกร์" }
];
const ALL_DAY_LABELS = {
  mon: "วันจันทร์",
  tue: "วันอังคาร",
  wed: "วันพุธ",
  thu: "วันพฤหัสบดี",
  fri: "วันศุกร์",
  sat: "วันเสาร์",
  sun: "วันอาทิตย์"
};
const JS_DAY_MAP = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

let stateData = {
  teachers: {},
  heartbeats: {},
  faultLogs: []
};
let dismissedFaultKey = "";
let activeFaultKey = "";
let modalContext = { tid: null, day: "mon", editIndex: -1 };
let isSyncingStatus = false;
let lastLogFirestoreSyncMs = 0;
let lastRenderedSignature = "";

onAuthStateChanged(auth, (user) => {
  if (!user && localStorage.getItem("isInspectorLoggedIn") !== "true") {
    window.location.href = "login.html";
  }
});

// แปลงค่าเวลา Heartbeat จาก Firestore
function getLastSeenMs(hb) {
  if (!hb || !hb.lastSeen) return 0;
  if (typeof hb.lastSeen === "number") return hb.lastSeen;
  if (typeof hb.lastSeen.toMillis === "function") return hb.lastSeen.toMillis();
  if (typeof hb.lastSeen.seconds === "number") return hb.lastSeen.seconds * 1000;
  return 0;
}

// แปลงจำนวนวินาทีให้อ่านง่ายแบบเรียลไทม์
function formatDurationThai(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec < 60) return `${sec} วินาที`;
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (mins < 60) {
    return remSec > 0 ? `${mins} นาที ${remSec} วินาที` : `${mins} นาที`;
  }
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs} ชั่วโมง ${remMin} นาที` : `${hrs} ชั่วโมง`;
}

// คืนค่าวันและเวลาปัจจุบัน (แสดงวินาทีสดแบบเรียลไทม์)
function getEvaluationClock() {
  const clockMode = document.getElementById("clockModeSelect")?.value || "REAL";
  if (clockMode === "SIM") {
    const dayKey = document.getElementById("simDaySelect")?.value || "mon";
    const timeStr = document.getElementById("simTimeInput")?.value || "09:45";
    const [hh, mm] = timeStr.split(":").map(Number);
    return {
      isSim: true,
      dayKey,
      nowMin: (hh || 0) * 60 + (mm || 0),
      label: `จำลอง: ${ALL_DAY_LABELS[dayKey] || dayKey} ${timeStr} น.`
    };
  }

  const now = new Date();
  const dayKey = JS_DAY_MAP[now.getDay()];
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return {
    isSim: false,
    dayKey,
    nowMin: now.getHours() * 60 + now.getMinutes(),
    label: `เวลาจริง (${ALL_DAY_LABELS[dayKey]}): ${hh}:${mm}:${ss} น.`
  };
}

// ตรวจสอบว่าอยู่นอกเวลาทำการหรือไม่ (เสาร์-อาทิตย์ หรือ หลัง 16:30 น. จนถึงก่อน 08:30 น.)
function getOffHoursInfo(clock) {
  if (clock.dayKey === "sat" || clock.dayKey === "sun") {
    return {
      isOff: true,
      reason: "วันหยุดเสาร์-อาทิตย์ (ปิดไฟและงดแจ้งเตือนอัตโนมัติ)"
    };
  }
  if (clock.nowMin < ACTIVE_START_MIN) {
    return {
      isOff: true,
      reason: "นอกเวลาทำการ (ก่อน 08:30 น. - ปิดไฟจนกว่าจะถึงคาบแรก)"
    };
  }
  if (clock.nowMin >= ACTIVE_END_MIN) {
    return {
      isOff: true,
      reason: "หลังคาบสุดท้าย (หลัง 16:30 น. - ปิดไฟและงดแจ้งเตือนจนถึง 08:30 น.)"
    };
  }
  return { isOff: false, reason: "" };
}

function getSlotTimeBounds(slot) {
  const sp = PERIODS[Number(slot.startPeriod ?? 1)] || PERIODS[1];
  const ep = PERIODS[Number(slot.endPeriod ?? sp.id)] || sp;
  const startLabel = sp.timeText.split("-")[0];
  const endLabel = ep.timeText.split("-")[1];
  return {
    startMin: sp.startMin,
    endMin: ep.endMin,
    rangeText: `${startLabel}-${endLabel}`
  };
}

function computeTeacherStatus(teacher, clock) {
  const mode = teacher.mode || "AUTO";
  if (mode === "BUSY") return { status: "BUSY", reason: "ผู้ดูแลบังคับสถานะ: มีงาน (ไฟสีแดง)", activeSlotIndex: -1 };
  if (mode === "FREE") return { status: "FREE", reason: "ผู้ดูแลบังคับสถานะ: ว่าง (ไฟสีเขียว)", activeSlotIndex: -1 };
  if (mode === "FAULT") return { status: "FAULT", reason: "ปิดไฟ / จำลองระบบขัดข้อง (ไฟดับ)", activeSlotIndex: -1 };

  // โหมดอัตโนมัติ: หากอยู่นอกเวลาเรียน (หลัง 16:30 - ก่อน 08:30 หรือ เสาร์-อาทิตย์) ให้ปิดไฟทั้งหมด
  const offInfo = getOffHoursInfo(clock);
  if (offInfo.isOff) {
    return {
      status: "OFF",
      reason: offInfo.reason,
      activeSlotIndex: -1
    };
  }

  const slots = Array.isArray(teacher.schedules?.[clock.dayKey]) ? teacher.schedules[clock.dayKey] : [];
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const bounds = getSlotTimeBounds(s);
    if (clock.nowMin >= bounds.startMin && clock.nowMin < bounds.endMin) {
      return {
        status: "BUSY",
        reason: `ติดสอน/กิจกรรม (${bounds.rangeText} น.) : ${s.subject} [ห้อง/สถานที่: ${s.room || "-"}]`,
        activeSlotIndex: i
      };
    }
  }
  return { status: "FREE", reason: "ว่างตามตารางสอนปัจจุบัน (ไฟสีเขียว)", activeSlotIndex: -1 };
}

function beepAlert() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(580, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch (e) {}
}

async function saveAndSyncAll(customLogs = null) {
  if (isSyncingStatus) return;
  isSyncingStatus = true;
  try {
    const clock = getEvaluationClock();
    const updatedTeachers = {};

    Object.entries(stateData.teachers || {}).forEach(([tid, t]) => {
      const evalRes = computeTeacherStatus(t, clock);
      updatedTeachers[tid] = {
        ...t,
        currentStatus: evalRes.status,
        statusReason: evalRes.reason
      };
    });

    stateData.teachers = updatedTeachers;
    if (customLogs !== null) stateData.faultLogs = customLogs;

    await setDoc(DOC_REF, {
      teachers: stateData.teachers,
      faultLogs: (stateData.faultLogs || []).slice(0, 30),
      updatedAt: Date.now()
    }, { merge: true });
  } finally {
    isSyncingStatus = false;
  }
}

// ตรวจสอบการเปลี่ยนคาบเรียน / เข้า-ออกเวลาทำการ -> ถ้าสถานะเปลี่ยนให้ซิงก์ขึ้น Firebase ทันที
function autoSyncScheduleTransition() {
  const clock = getEvaluationClock();
  let needsSync = false;

  Object.entries(stateData.teachers || {}).forEach(([tid, t]) => {
    const evalRes = computeTeacherStatus(t, clock);
    if (t.currentStatus !== evalRes.status || t.statusReason !== evalRes.reason) {
      needsSync = true;
    }
  });

  if (needsSync) {
    saveAndSyncAll().catch(() => {});
  }
}

// ตรวจสอบการเชื่อมต่อ ESP32 (จะแจ้งเตือนเฉพาะวันจันทร์-ศุกร์ เวลา 08:30 - 16:30 น.)
function checkEsp32Health() {
  const now = Date.now();
  const clock = getEvaluationClock();
  const offInfo = getOffHoursInfo(clock);

  const banner = document.getElementById("faultBanner");
  const bannerMsg = document.getElementById("faultBannerMsg");
  const logs = Array.isArray(stateData.faultLogs) ? [...stateData.faultLogs] : [];

  // หากอยู่นอกเวลาทำการ (หลัง 16:30 - ก่อน 08:30 หรือ วันเสาร์-อาทิตย์) ให้ปิดการแจ้งเตือนทั้งหมด
  if (offInfo.isOff) {
    banner?.classList.remove("active");
    dismissedFaultKey = "";
    activeFaultKey = "";

    if (logs[0] && logs[0].isActive) {
      logs[0].isActive = false;
      logs[0].detail = `${logs[0].detail} (สิ้นสุดเวลาทำการ - หยุดแจ้งเตือนอัตโนมัติ)`;
      stateData.faultLogs = logs.slice(0, 30);
      saveAndSyncAll(stateData.faultLogs).catch(() => {});
    }
    renderFaultLogs();
    return;
  }

  const faultItems = [];
  Object.entries(stateData.teachers || {}).forEach(([tid, t]) => {
    const hb = stateData.heartbeats?.[tid];
    const lastSeen = getLastSeenMs(hb);
    const isOffline = !lastSeen || (now - lastSeen > OFFLINE_TIMEOUT_MS);

    if (t.mode === "FAULT") {
      faultItems.push({
        key: `${tid}:FAULT`,
        text: `${tid} (${t.name}): ถูกสั่งปิดระบบ/จำลองขัดข้อง`
      });
    } else if (isOffline) {
      const durationText = lastSeen
        ? `ขาดการติดต่อนาน ${formatDurationThai((now - lastSeen) / 1000)}`
        : "ยังไม่พบสัญญาณเชื่อมต่อ";
      faultItems.push({
        key: `${tid}:OFFLINE`,
        text: `${tid} (${t.name}): ${durationText}`
      });
    }
  });

  activeFaultKey = faultItems.map(f => f.key).join("|");
  const combinedDetail = faultItems.map(f => f.text).join(" • ");
  let mustSyncFirestore = false;

  if (faultItems.length > 0) {
    if (activeFaultKey !== dismissedFaultKey) {
      banner?.classList.add("active");
      if (bannerMsg) bannerMsg.textContent = combinedDetail;
    } else {
      banner?.classList.remove("active");
    }

    const topLog = logs[0];
    if (topLog && topLog.isActive && topLog.faultKey === activeFaultKey) {
      topLog.detail = combinedDetail;
      stateData.faultLogs = logs;
      if (now - lastLogFirestoreSyncMs >= 10000) {
        mustSyncFirestore = true;
      }
    } else {
      if (topLog && topLog.isActive) {
        topLog.isActive = false;
      }
      beepAlert();
      logs.unshift({
        faultKey: activeFaultKey,
        isActive: true,
        time: new Date().toLocaleString("th-TH"),
        detail: combinedDetail
      });
      stateData.faultLogs = logs.slice(0, 30);
      mustSyncFirestore = true;
    }
  } else {
    banner?.classList.remove("active");
    dismissedFaultKey = "";

    if (logs[0] && logs[0].isActive) {
      logs[0].isActive = false;
      logs[0].detail = `${logs[0].detail} (กลับมาออนไลน์แล้วเมื่อ ${new Date().toLocaleTimeString("th-TH")})`;
      stateData.faultLogs = logs.slice(0, 30);
      mustSyncFirestore = true;
    }
  }

  renderFaultLogs();

  if (mustSyncFirestore) {
    lastLogFirestoreSyncMs = now;
    saveAndSyncAll(stateData.faultLogs).catch(() => {});
  }
}

function renderFaultLogs() {
  const logsBox = document.getElementById("faultLogsContainer");
  if (!logsBox) return;
  const logs = stateData.faultLogs || [];
  logsBox.innerHTML = logs.length === 0
    ? "ยังไม่มีประวัติเหตุการณ์ขัดข้อง"
    : logs.map(l => `
        <div style="padding:5px 0; border-bottom:1px dashed var(--border-color);">
          <strong style="color:${l.isActive ? "#f43f5e" : "var(--text-muted)"};">[เริ่มเมื่อ ${l.time}]</strong> ${l.detail}
        </div>
      `).join("");
}

function getDeviceBadgeHtml(tid, clock) {
  const hb = stateData.heartbeats?.[tid];
  const lastSeen = getLastSeenMs(hb);
  const now = Date.now();
  const diffSec = lastSeen > 0 ? Math.max(0, Math.floor((now - lastSeen) / 1000)) : 0;
  const isOnline = lastSeen > 0 && (now - lastSeen <= OFFLINE_TIMEOUT_MS);
  const offInfo = getOffHoursInfo(clock);

  if (isOnline) {
    return `<span class="device-online"><i class="fa-solid fa-wifi"></i> ESP32 ออนไลน์ (${diffSec} วิที่แล้ว)</span>`;
  }
  if (offInfo.isOff) {
    return `<span class="device-standby"><i class="fa-solid fa-moon"></i> พักระบบนอกเวลาทำการ</span>`;
  }
  return `<span class="device-offline"><i class="fa-solid fa-circle-exclamation"></i> ESP32 ขัดข้อง / ออฟไลน์</span>`;
}

// อัปเดตเฉพาะตัวเลขเวลาสดทุก 1 วินาที (ไม่รีโหลดตารางเพื่อไม่ให้ขัดจังหวะการคลิกปุ่ม)
function updateLiveClockAndCounters() {
  const clock = getEvaluationClock();
  const clockBadge = document.getElementById("activeClockBadge");
  if (clockBadge) clockBadge.textContent = clock.label;

  Object.entries(stateData.teachers || {}).forEach(([tid]) => {
    const badgeEl = document.querySelector(`[data-device-badge="${tid}"]`);
    if (badgeEl) {
      badgeEl.innerHTML = getDeviceBadgeHtml(tid, clock);
    }
  });
}

// สร้างตารางสอน HTML รายสัปดาห์
function buildTimetableHtml(tid, teacher, clock, activeSlotIndex) {
  const headerCols = PERIODS.map(p => `<th>${p.label}<small>${p.timeText}</small></th>`).join("");

  const bodyRows = DAYS.map(day => {
    const slots = Array.isArray(teacher.schedules?.[day.key]) ? teacher.schedules[day.key] : [];
    const periodToSlot = new Array(PERIODS.length).fill(null);

    slots.forEach((s, idx) => {
      const sp = Math.max(0, Math.min(8, Number(s.startPeriod ?? 0)));
      const ep = Math.max(sp, Math.min(8, Number(s.endPeriod ?? sp)));
      for (let p = sp; p <= ep; p++) {
        periodToSlot[p] = { slot: s, index: idx, isStart: p === sp, span: ep - sp + 1 };
      }
    });

    let cellsHtml = `<td class="day-col">${day.label}</td>`;
    let p = 0;
    while (p < PERIODS.length) {
      const cellInfo = periodToSlot[p];
      if (cellInfo && cellInfo.isStart) {
        const s = cellInfo.slot;
        const isCurrentNow = day.key === clock.dayKey && cellInfo.index === activeSlotIndex;
        cellsHtml += `
          <td colspan="${cellInfo.span}" class="cell-busy ${isCurrentNow ? "cell-now" : ""}"
              data-edit-slot="${tid}:${day.key}:${cellInfo.index}" title="คลิกเพื่อแก้ไขหรือลบคาบนี้">
            <div class="cell-room">${s.room || "-"}</div>
            <div class="cell-subj">${s.subject || "มีภารกิจ"}</div>
            <div class="cell-group">${s.group || ""}</div>
          </td>
        `;
        p += cellInfo.span;
      } else if (!cellInfo) {
        cellsHtml += `
          <td class="cell-empty" data-new-slot="${tid}:${day.key}:${p}" title="คลิกเพื่อเพิ่มวิชา/กิจกรรมในคาบนี้">
            + ว่าง
          </td>
        `;
        p += 1;
      } else {
        p += 1;
      }
    }

    return `<tr>${cellsHtml}</tr>`;
  }).join("");

  return `
    <div class="timetable-wrap">
      <table class="timetable">
        <thead>
          <tr>
            <th style="width:92px;">วัน/เวลา</th>
            ${headerCols}
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
  `;
}

function renderUI(forceRender = false) {
  const container = document.getElementById("teachersListContainer");
  if (!container) return;

  const clock = getEvaluationClock();
  updateLiveClockAndCounters();

  const entries = Object.entries(stateData.teachers || {});
  const currentSignature = JSON.stringify({
    dayKey: clock.dayKey,
    teachers: entries.map(([tid, t]) => {
      const ev = computeTeacherStatus(t, clock);
      return {
        tid,
        name: t.name,
        mode: t.mode,
        status: ev.status,
        reason: ev.reason,
        activeSlotIndex: ev.activeSlotIndex,
        schedules: t.schedules
      };
    })
  });

  if (!forceRender && currentSignature === lastRenderedSignature) {
    return;
  }
  lastRenderedSignature = currentSignature;

  if (entries.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align:center; padding:28px; color:var(--text-muted);">
        ยังไม่มีรายชื่ออาจารย์ กรุณาเพิ่มรหัส (เช่น <strong>T1</strong>) และชื่ออาจารย์ด้านบน
      </div>`;
    return;
  }

  container.innerHTML = entries.map(([tid, t]) => {
    const evalRes = computeTeacherStatus(t, clock);

    let ledBadge = `<span class="status-pill pill-fault">⚫ ไฟดับ (ระบบขัดข้อง / ปิดไฟ)</span>`;
    if (evalRes.status === "BUSY") {
      ledBadge = `<span class="status-pill pill-busy">🔴 ไฟสีแดง (BUSY - มีงาน)</span>`;
    } else if (evalRes.status === "FREE") {
      ledBadge = `<span class="status-pill pill-free">🟢 ไฟสีเขียว (FREE - ว่าง)</span>`;
    } else if (evalRes.status === "OFF") {
      ledBadge = `<span class="status-pill pill-fault">⚫ ปิดไฟนอกเวลาทำการ</span>`;
    }

    const mode = t.mode || "AUTO";
    const timetableHtml = buildTimetableHtml(tid, t, clock, evalRes.activeSlotIndex);

    return `
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <span style="background:rgba(49,151,149,0.2); color:var(--primary-color); border:1px solid rgba(49,151,149,0.4); padding:3px 10px; border-radius:8px; font-weight:600; font-size:0.86rem;">${tid}</span>
            <strong style="font-size:1.05rem; color:var(--text-heading);">${t.name}</strong>
            ${ledBadge}
          </div>

          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span data-device-badge="${tid}">${getDeviceBadgeHtml(tid, clock)}</span>
            <button type="button" class="btn btn-danger" style="padding:5px 10px; font-size:0.78rem;" data-del-teacher="${tid}" title="ลบอาจารย์">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:10px;">
          <div style="font-size:0.82rem; color:var(--text-muted);">${evalRes.reason}</div>
          <div class="mode-group">
            <button type="button" class="mode-btn ${mode === "AUTO" ? "active-auto" : ""}" data-set-mode="${tid}:AUTO">🕒 อัตโนมัติตามตาราง</button>
            <button type="button" class="mode-btn ${mode === "BUSY" ? "active-busy" : ""}" data-set-mode="${tid}:BUSY">🔴 บังคับไฟแดง</button>
            <button type="button" class="mode-btn ${mode === "FREE" ? "active-free" : ""}" data-set-mode="${tid}:FREE">🟢 บังคับไฟเขียว</button>
            <button type="button" class="mode-btn ${mode === "FAULT" ? "active-fault" : ""}" data-set-mode="${tid}:FAULT">⚫ ปิดไฟ (ขัดข้อง)</button>
          </div>
        </div>

        ${timetableHtml}
      </div>
    `;
  }).join("");

  bindDynamicButtons();
}

function openSlotModal(tid, day, editIndex = -1, defaultPeriod = 1) {
  modalContext = { tid, day, editIndex };
  const modal = document.getElementById("slotModal");
  const daySel = document.getElementById("modalDaySelect");
  const startSel = document.getElementById("modalStartPeriod");
  const endSel = document.getElementById("modalEndPeriod");
  const roomInp = document.getElementById("modalRoomInput");
  const subjInp = document.getElementById("modalSubjectInput");
  const grpInp = document.getElementById("modalGroupInput");
  const delBtn = document.getElementById("deleteSlotBtn");

  daySel.value = day;

  if (editIndex >= 0 && stateData.teachers[tid]?.schedules?.[day]?.[editIndex]) {
    const item = stateData.teachers[tid].schedules[day][editIndex];
    startSel.value = String(item.startPeriod ?? 1);
    endSel.value = String(item.endPeriod ?? item.startPeriod ?? 1);
    roomInp.value = item.room || "";
    subjInp.value = item.subject || "";
    grpInp.value = item.group || "";
    delBtn.style.display = "inline-flex";
  } else {
    startSel.value = String(defaultPeriod);
    endSel.value = String(defaultPeriod);
    roomInp.value = "";
    subjInp.value = "";
    grpInp.value = "";
    delBtn.style.display = "none";
  }

  modal?.classList.add("open");
}

function closeSlotModal() {
  document.getElementById("slotModal")?.classList.remove("open");
}

function bindDynamicButtons() {
  document.querySelectorAll("[data-set-mode]").forEach(btn => {
    btn.onclick = async () => {
      const [tid, newMode] = btn.getAttribute("data-set-mode").split(":");
      if (!stateData.teachers[tid]) return;
      stateData.teachers[tid].mode = newMode;
      renderUI(true);
      await saveAndSyncAll();
    };
  });

  document.querySelectorAll("[data-new-slot]").forEach(td => {
    td.onclick = () => {
      const [tid, day, pStr] = td.getAttribute("data-new-slot").split(":");
      openSlotModal(tid, day, -1, parseInt(pStr, 10));
    };
  });

  document.querySelectorAll("[data-edit-slot]").forEach(td => {
    td.onclick = () => {
      const [tid, day, idxStr] = td.getAttribute("data-edit-slot").split(":");
      openSlotModal(tid, day, parseInt(idxStr, 10));
    };
  });

  document.querySelectorAll("[data-del-teacher]").forEach(btn => {
    btn.onclick = async () => {
      const tid = btn.getAttribute("data-del-teacher");
      if (!confirm(`ลบข้อมูลอาจารย์ ${tid} (${stateData.teachers[tid]?.name}) ใช่หรือไม่?`)) return;
      delete stateData.teachers[tid];
      renderUI(true);
      await saveAndSyncAll();
    };
  });
}

function initPeriodSelectors() {
  const startSel = document.getElementById("modalStartPeriod");
  const endSel = document.getElementById("modalEndPeriod");
  if (!startSel || !endSel) return;

  const opts = PERIODS.map(p => `<option value="${p.id}">${p.label} (${p.timeText})</option>`).join("");
  startSel.innerHTML = opts;
  endSel.innerHTML = opts;

  startSel.onchange = () => {
    if (parseInt(endSel.value, 10) < parseInt(startSel.value, 10)) {
      endSel.value = startSel.value;
    }
  };
}

document.getElementById("saveSlotBtn")?.addEventListener("click", async () => {
  const { tid, day: origDay, editIndex } = modalContext;
  if (!tid || !stateData.teachers[tid]) return;

  const targetDay = document.getElementById("modalDaySelect").value;
  const sp = parseInt(document.getElementById("modalStartPeriod").value, 10);
  const ep = Math.max(sp, parseInt(document.getElementById("modalEndPeriod").value, 10));
  const room = (document.getElementById("modalRoomInput").value || "").trim();
  const subject = (document.getElementById("modalSubjectInput").value || "").trim() || "มีภารกิจ";
  const group = (document.getElementById("modalGroupInput").value || "").trim();

  if (!stateData.teachers[tid].schedules) stateData.teachers[tid].schedules = {};
  if (!Array.isArray(stateData.teachers[tid].schedules[origDay])) stateData.teachers[tid].schedules[origDay] = [];
  if (!Array.isArray(stateData.teachers[tid].schedules[targetDay])) stateData.teachers[tid].schedules[targetDay] = [];

  if (editIndex >= 0) {
    stateData.teachers[tid].schedules[origDay].splice(editIndex, 1);
  }

  stateData.teachers[tid].schedules[targetDay] = stateData.teachers[tid].schedules[targetDay].filter(item => {
    const iStart = Number(item.startPeriod ?? 0);
    const iEnd = Number(item.endPeriod ?? iStart);
    return ep < iStart || sp > iEnd;
  });

  stateData.teachers[tid].schedules[targetDay].push({
    startPeriod: sp,
    endPeriod: ep,
    room,
    subject,
    group
  });
  stateData.teachers[tid].schedules[targetDay].sort((a, b) => a.startPeriod - b.startPeriod);

  closeSlotModal();
  renderUI(true);
  await saveAndSyncAll();
});

document.getElementById("deleteSlotBtn")?.addEventListener("click", async () => {
  const { tid, day, editIndex } = modalContext;
  if (tid && editIndex >= 0 && stateData.teachers[tid]?.schedules?.[day]) {
    stateData.teachers[tid].schedules[day].splice(editIndex, 1);
    closeSlotModal();
    renderUI(true);
    await saveAndSyncAll();
  }
});

document.getElementById("closeSlotModalBtn")?.addEventListener("click", closeSlotModal);
document.getElementById("cancelSlotBtn")?.addEventListener("click", closeSlotModal);

// ดึงตารางสอนจากระบบตรวจห้องเรียน (settings/room_template)
document.getElementById("syncFromRoomsBtn")?.addEventListener("click", async () => {
  try {
    const tplSnap = await getDoc(doc(db, "settings", "room_template"));
    if (!tplSnap.exists() || !tplSnap.data().rooms) {
      alert("ไม่พบข้อมูลตารางเรียนในระบบตรวจห้องเรียน");
      return;
    }
    const rooms = tplSnap.data().rooms;
    let importedCount = 0;

    Object.entries(stateData.teachers || {}).forEach(([tid, t]) => {
      const cleanTName = t.name.replace(/^(อาจารย์|นาย|นางสาว|นาง|อ\.|ดร\.)\s*/g, "").trim();
      if (!cleanTName) return;

      const newSched = { mon: [], tue: [], wed: [], thu: [], fri: [] };
      Object.values(rooms).forEach(room => {
        DAYS.forEach(d => {
          const s = room.schedules?.[d.key];
          if (s && s.teacher && s.teacher !== "ไม่ระบุ" && s.teacher.includes(cleanTName)) {
            const digits = String(s.periodTime || "").replace(/\D/g, "");
            let sp = 1, ep = 1;
            if (digits.length === 8) {
              const sMin = parseInt(digits.slice(0, 2), 10) * 60 + parseInt(digits.slice(2, 4), 10);
              const eMin = parseInt(digits.slice(4, 6), 10) * 60 + parseInt(digits.slice(6, 8), 10);
              const foundStart = PERIODS.find(p => sMin >= p.startMin && sMin < p.endMin);
              const foundEnd = [...PERIODS].reverse().find(p => eMin > p.startMin && eMin <= p.endMin + 15);
              if (foundStart) sp = foundStart.id;
              if (foundEnd && foundEnd.id >= sp) ep = foundEnd.id;
            }
            newSched[d.key].push({
              startPeriod: sp,
              endPeriod: ep,
              room: (room.name || "").replace(/^ห้อง\s*/g, ""),
              subject: s.subject !== "ไม่ระบุ" ? s.subject : "สอน",
              group: s.classGroup !== "ไม่ระบุ" ? s.classGroup : ""
            });
            importedCount++;
          }
        });
      });

      if (importedCount > 0) {
        stateData.teachers[tid].schedules = newSched;
      }
    });

    renderUI(true);
    await saveAndSyncAll();
    alert(`ดึงตารางสอนจากระบบตรวจห้องเรียนเรียบร้อยแล้ว (พบ ${importedCount} รายการ)`);
  } catch (err) {
    console.error(err);
    alert("เกิดข้อผิดพลาดในการดึงตารางสอน");
  }
});

document.getElementById("addTeacherBtn")?.addEventListener("click", async () => {
  const tid = (document.getElementById("inputTeacherId")?.value || "").trim().toUpperCase();
  const name = (document.getElementById("inputTeacherName")?.value || "").trim();
  if (!tid || !name) {
    alert("กรุณากรอกรหัสบอร์ด (เช่น T1) และชื่ออาจารย์ให้ครบถ้วน");
    return;
  }
  stateData.teachers[tid] = {
    name,
    mode: "AUTO",
    currentStatus: "FREE",
    schedules: { mon: [], tue: [], wed: [], thu: [], fri: [] }
  };
  document.getElementById("inputTeacherId").value = "";
  document.getElementById("inputTeacherName").value = "";
  renderUI(true);
  await saveAndSyncAll();
});

document.getElementById("clockModeSelect")?.addEventListener("change", (e) => {
  const isSim = e.target.value === "SIM";
  document.getElementById("simDaySelect").disabled = !isSim;
  document.getElementById("simTimeInput").disabled = !isSim;
  renderUI(true);
  saveAndSyncAll().catch(() => {});
});

document.getElementById("simDaySelect")?.addEventListener("change", () => {
  renderUI(true);
  saveAndSyncAll().catch(() => {});
});

document.getElementById("simTimeInput")?.addEventListener("change", () => {
  renderUI(true);
  saveAndSyncAll().catch(() => {});
});

document.getElementById("dismissFaultBtn")?.addEventListener("click", () => {
  dismissedFaultKey = activeFaultKey;
  document.getElementById("faultBanner")?.classList.remove("active");
});

document.getElementById("clearLogsBtn")?.addEventListener("click", async () => {
  stateData.faultLogs = [];
  renderFaultLogs();
  await saveAndSyncAll([]);
});

initPeriodSelectors();

// รับข้อมูลจาก Firebase แบบเรียลไทม์ทันทีที่เกิดการเปลี่ยนแปลง
onSnapshot(DOC_REF, (snap) => {
  if (snap.exists()) {
    const d = snap.data();
    stateData.teachers = d.teachers || {};
    stateData.heartbeats = d.heartbeats || {};
    stateData.faultLogs = Array.isArray(d.faultLogs) ? d.faultLogs : [];
  }
  renderUI();
  checkEsp32Health();
});

// ทำงานทุก 1 วินาที: อัปเดตเวลาสด เช็กการเปลี่ยนคาบเรียน และตรวจสอบเวลาทำการแบบเรียลไทม์
setInterval(() => {
  autoSyncScheduleTransition();
  checkEsp32Health();
  renderUI();
}, 1000);