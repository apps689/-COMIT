import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// ข้อมูลเฉพาะของโรงเรียนประจำโดเมนนี้
export const SCHOOL_INFO = {
  id: "1",
  name: "วิทยาลัยเทคโนโลยีพณิชยการอยุธยา",
  shortName: "ATCC",
  logo: "assets/images/Gemini_Generated_Image_kwsv6jkwsv6jkwsv.jfif"
};

// ลิงก์ Google Apps Script (.exec) ส่วนกลางสำหรับอัปโหลดรูปภาพและเช็กพื้นที่ Drive
export const GOOGLE_APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzuWIkLFFM6qgIOUr5FlLUn6LMP51IV3iC8A6i72EunfxglpR0EpYFy3OYyTv7rxiFT/exec";

// ซิงก์ข้อมูลโรงเรียนประจำโดเมนลง localStorage อัตโนมัติ (ป้องกันชื่อโรงเรียนค้างข้ามระบบ)
try {
  localStorage.setItem("active_school_id", SCHOOL_INFO.id);
  localStorage.setItem("active_school_name", SCHOOL_INFO.name);
  localStorage.setItem("active_school_short_name", SCHOOL_INFO.shortName);
} catch (e) {
  // ข้ามกรณีเบราว์เซอร์บล็อก localStorage
}

const firebaseConfig = {
  apiKey: atob("QUl6YVN5RFN6QzNQMkx5ZHNTY3FiVm9WajZHcnBFdFRwYk5wb3Zz"),
  authDomain: "classroom-inspection-rep-9c96d.firebaseapp.com",
  projectId: "classroom-inspection-rep-9c96d",
  storageBucket: "classroom-inspection-rep-9c96d.firebasestorage.app",
  messagingSenderId: "228014937916",
  appId: "1:228014937916:web:57915d54a2a8915d573039"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
export const ACTIVE_SCHOOL_ID = SCHOOL_INFO.id;
export default app;