// js/version-checker.js

async function checkAppVersion() {
  try {
    // ตรวจสอบว่าเปิดจากหน้าในโฟลเดอร์ pages/ หรือหน้าหลัก
    const isSubPage = window.location.pathname.includes("/pages/");
    const versionUrl = (isSubPage ? "../version.json" : "./version.json") + "?t=" + Date.now();

    // ดึงเลขเวอร์ชันล่าสุดจาก Server (ไม่ใช้ Cache)
    const response = await fetch(versionUrl, { cache: "no-store" });
    if (!response.ok) return;

    const data = await response.json();
    const latestVersion = data.version;
    if (!latestVersion) return;

    // 1. แสดงเลขเวอร์ชันในจุดที่วาง id="appVersionBadge" ไว้
    document.querySelectorAll("#appVersionBadge").forEach(el => {
      el.textContent = `v${latestVersion}`;
    });

    // 2. เทียบกับเวอร์ชันที่เครื่องผู้ใช้จำไว้ (แยกตามโดเมนอัตโนมัติ)
    const currentLocalVersion = localStorage.getItem("app_version");

    if (!currentLocalVersion) {
      localStorage.setItem("app_version", latestVersion);
    } else if (currentLocalVersion !== latestVersion) {
      localStorage.setItem("app_version", latestVersion);
      showUpdateToast(latestVersion);
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    }
  } catch (err) {
    console.warn("ตรวจสอบเวอร์ชันไม่สำเร็จ:", err);
  }
}

// แถบแจ้งเตือนมุมขวาล่างก่อนรีเฟรช
function showUpdateToast(newVersion) {
  const toast = document.createElement("div");
  toast.style.cssText = `
    position: fixed; bottom: 20px; right: 20px; z-index: 99999;
    background: #319795; color: #fff; padding: 12px 18px;
    border-radius: 10px; font-family: 'Kanit', sans-serif; font-size: 0.9rem;
    box-shadow: 0 10px 25px rgba(0,0,0,0.4); display: flex; align-items: center; gap: 10px;
  `;
  toast.innerHTML = `<i class="fa-solid fa-rotate fa-spin"></i> พบอัปเดตระบบใหม่ (v${newVersion}) กำลังรีเฟรช...`;
  document.body.appendChild(toast);
}

// รอให้หน้าเว็บโหลดโครงสร้างเสร็จก่อนเช็กครั้งแรก (ป้องกัน Badge ไม่แสดงผล)
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", checkAppVersion);
} else {
  checkAppVersion();
}

// เช็กซ้ำทุกๆ 5 นาทีเผื่อเปิดหน้าเว็บทิ้งไว้
setInterval(checkAppVersion, 5 * 60 * 1000);