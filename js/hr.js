/* ==========================================================================
   人資系統（nw-hr.html）
   - 僅系統管理員可觀看與編輯（sessionStorage.csp_role === "admin"）
   - 涵蓋總公司（「幹部」角色）與各社區案場（「工作」角色）
   - 功能：人資總覽／人員名冊（含薪資設定）／薪資核算／出勤統計／獎懲紀錄
   - 資料集合：hr_staff（人資主檔）、hr_payroll（每月薪資）、hr_settings（薪資規則）
   ========================================================================== */
(() => {
  "use strict";

  const firebaseConfig = window.FIREBASE_CONFIG;
  if (!firebaseConfig) throw new Error("Missing FIREBASE_CONFIG");
  try { firebase.initializeApp(firebaseConfig); } catch {}
  const auth = firebase.auth();
  const db = firebase.firestore();
  const FV = firebase.firestore.FieldValue;
  try {
    db.settings({
      experimentalAutoDetectLongPolling: true,
      experimentalForceLongPolling: true,
      useFetchStreams: false,
      ignoreUndefinedProperties: true,
    });
  } catch {}

  /* ------------------------------------------------------------------ 常數 */
  const WORK_CATS = ["總幹事", "秘書", "清潔", "機電", "保全"];
  const COMPANY_CATS = ["督導", "課長", "襄理", "處長", "特助", "協理", "行政"];
  const LEAVE_TYPES = ["特休", "事假", "病假", "公假", "婚假", "喪假", "產假", "其他"];
  const EMP_TYPES = ["全職", "兼職", "約聘", "臨時", "顧問"];
  const PAY_STATUS = { draft: "草稿", confirmed: "已確認", paid: "已發放" };

  const DEFAULT_RULES = {
    workDaysPerMonth: 30,
    hoursPerDay: 8,
    otRateWeekday1: 1.34,
    otRateWeekday2: 1.67,
    otRateRest1: 1.34,
    otRateRest2: 1.67,
    otRateHoliday: 2.0,
    otFirstHours: 2,
    fullAttendanceBonus: 1000,
    lateDeductionPerMin: 0,
    earlyDeductionPerMin: 0,
    absentDeductionRatio: 1,
    leaveDeductionRatio: { 特休: 0, 事假: 1, 病假: 0.5, 公假: 0, 婚假: 0, 喪假: 0, 產假: 0, 其他: 0 },
    incomeTaxRate: 0.05,
    incomeTaxThreshold: 0,
  };

  /* ------------------------------------------------------------------ 狀態 */
  const STATE = {
    page: "overview",
    month: monthKey(new Date()),
    role: "all",
    community: "all",
    category: "all",
    status: "all",
    search: "",
    staff: [],
    hrMap: {},
    communities: [],
    payroll: {},      // uid -> payroll row
    payrollLoadedMonth: "",
    attendance: null, // uid -> agg（本次計算結果）
    attendanceMonth: "",
    awards: null,
    awardsMonth: "",
    rules: Object.assign({}, DEFAULT_RULES),
    dutyCache: {},
    user: null,
    profile: null,
    busy: false,
  };

  /* --------------------------------------------------------------- 工具函式 */
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function monthKey(d) { const t = d instanceof Date ? d : new Date(); return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}`; }
  function daysInMonth(mk) {
    const p = String(mk || "").split("-").map(Number);
    if (!p[0] || !p[1]) return [];
    const n = new Date(p[0], p[1], 0).getDate();
    const out = [];
    for (let i = 1; i <= n; i++) out.push(`${p[0]}-${pad2(p[1])}-${pad2(i)}`);
    return out;
  }
  function monthRange(mk) { return { start: `${mk}-01`, end: `${mk}-31` }; }
  function todayKey() { const t = new Date(); return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`; }
  function weekdayZh(key) {
    const p = String(key || "").split("-").map(Number);
    if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return "";
    return ["日", "一", "二", "三", "四", "五", "六"][new Date(p[0], p[1] - 1, p[2]).getDay()] || "";
  }
  function isRestDay(key) { const w = weekdayZh(key); return w === "日" || w === "六"; }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  function fmtMoney(n) {
    const v = Math.round(num(n));
    return v.toLocaleString("zh-TW");
  }
  function fmtMoney2(n) { return num(n).toLocaleString("zh-TW", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function toDate(ts) { if (!ts) return null; if (ts.toDate) return ts.toDate(); if (ts instanceof Date) return ts; const d = new Date(ts); return isNaN(d.getTime()) ? null : d; }
  function msOf(ts) { const d = toDate(ts); return d ? d.getTime() : 0; }
  function fmtDateTime(ts) { const d = toDate(ts); if (!d) return "—"; return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
  function hmToMin(hm) { const m = String(hm || "").match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
  function monthLabel(mk) { const p = String(mk || "").split("-"); return p.length === 2 ? `${p[0]} 年 ${Number(p[1])} 月` : String(mk || ""); }
  function communityLabel(staffMember) {
    if (!staffMember) return "";
    if (staffMember.role === "幹部") {
      const names = (staffMember.communityNames || []).filter(Boolean);
      return names.length ? names.join("、") : "總公司";
    }
    const names = (staffMember.communityNames || []).filter(Boolean);
    return names.length ? names.join("、") : "—";
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }

  /* ------------------------------------------------------------------ 啟動 */
  document.addEventListener("DOMContentLoaded", () => {
    bindShell();
  });

  auth.onAuthStateChanged((user) => {
    const role = sessionStorage.getItem("csp_role");
    if (!user) { location.href = "index.html"; return; }
    if (role !== "admin") { location.href = "index.html"; return; }
    STATE.user = user;
    paintUserChip();
    loadSelfProfile();
    boot().catch((e) => { console.error(e); toast("載入失敗：" + (e && e.message ? e.message : e), true); });
  });

  async function boot() {
    bindTabs();
    renderTabs();
    setContent(`<div class="hr-loading">載入人資資料中…</div>`);
    await Promise.all([loadRules(), loadCommunities()]);
    await loadStaff();
    await loadPayrollForMonth(STATE.month);
    STATE.page = "overview";
    renderAll();
  }

  /* ------------------------------------------------------------- Shell / UI */
  function bindShell() {
    const closeBtn = $("#hrModalClose");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    const modal = $("#hrModal");
    if (modal) modal.addEventListener("click", (e) => { if (e.target.hasAttribute && e.target.hasAttribute("data-hr-close")) closeModal(); });
    const cModal = $("#hrConfirm");
    if (cModal) cModal.addEventListener("click", (e) => { if (e.target.hasAttribute && e.target.hasAttribute("data-hr-close")) closeConfirm(false); });
    const menuBtn = $("#btnUserMenu");
    if (menuBtn) menuBtn.addEventListener("click", (e) => { e.stopPropagation(); toggleUserMenu(); });
    document.addEventListener("click", () => closeUserMenu());
  }

  function pickInitial(name, email) {
    const s = String(name || "").trim() || String(email || "").trim();
    return s ? s.slice(0, 1).toUpperCase() : "U";
  }

  function paintUserChip() {
    const p = STATE.profile || {};
    const email = (STATE.user && STATE.user.email) || "";
    const displayName = String(p.displayName || p.name || p.fullName || (STATE.user && STATE.user.displayName) || "").trim();

    const greet = $("#userGreeting");
    if (greet) greet.textContent = displayName ? `Hi~${displayName}` : "系統管理員";

    const fb = $("#userAvatarFallback");
    const img = $("#userAvatarImg");
    const avatarUrl = String(p.avatarDataUrl || p.photoDataUrl || p.photoURL || (STATE.user && STATE.user.photoURL) || "").trim();
    if (fb) fb.textContent = pickInitial(displayName, email);
    if (avatarUrl && img) {
      img.src = avatarUrl;
      img.style.display = "block";
      if (fb) fb.style.display = "none";
    } else {
      if (img) img.style.display = "none";
      if (fb) fb.style.display = "";
    }

    const menu = $("#hrUserMenu");
    if (menu) {
      const hd = menu.querySelector(".hr-menu-hd");
      if (hd) hd.textContent = email ? `已登入：${email}` : "已登入";
    }
  }

  async function loadSelfProfile() {
    try {
      const uid = STATE.user && STATE.user.uid;
      if (!uid) { paintUserChip(); return; }
      const snap = await db.collection("users").doc(uid).get();
      STATE.profile = snap.exists ? (snap.data() || {}) : {};
    } catch (e) {
      console.warn("self profile load failed", e);
      STATE.profile = {};
    }
    paintUserChip();
  }

  function toggleUserMenu() {
    const menu = $("#hrUserMenu");
    if (!menu) return;
    menu.hidden = !menu.hidden;
    const btn = $("#btnUserMenu");
    if (btn) btn.setAttribute("aria-expanded", menu.hidden ? "false" : "true");
  }
  function closeUserMenu() { const menu = $("#hrUserMenu"); if (menu) menu.hidden = true; }

  function bindUserMenuActions() {
    const info = $("#hrMenuInfo");
    if (info) info.addEventListener("click", () => { closeUserMenu(); openProfileModal(); });
    const sys = $("#hrMenuSys");
    if (sys) sys.addEventListener("click", () => { closeUserMenu(); location.href = "system.html"; });
    const out = $("#hrMenuSignOut");
    if (out) out.addEventListener("click", async () => {
      closeUserMenu();
      try { sessionStorage.removeItem("csp_role"); sessionStorage.removeItem("csp_sysadmin"); await auth.signOut(); } catch {}
      location.href = "index.html";
    });
  }

  function bindTabs() {
    const nav = $("#hrTabs");
    if (!nav) return;
    nav.addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest("[data-hr-tab]");
      if (!b) return;
      setPage(b.getAttribute("data-hr-tab"));
    });
    bindUserMenuActions();
  }

  const TABS = [
    { id: "overview", label: "人資總覽" },
    { id: "staff", label: "人員名冊" },
    { id: "payroll", label: "薪資核算" },
    { id: "attendance", label: "出勤統計" },
    { id: "awards", label: "獎懲紀錄" },
  ];

  function renderTabs() {
    const nav = $("#hrTabs");
    if (!nav) return;
    nav.innerHTML = TABS.map((t) => `<button type="button" data-hr-tab="${t.id}" aria-current="${STATE.page === t.id ? "page" : "false"}">${esc(t.label)}</button>`).join("");
  }

  function setPage(p) {
    if (!TABS.some((t) => t.id === p)) return;
    STATE.page = p;
    closeModal();
    renderTabs();
    renderAll();
  }

  function setContent(html) { const el = $("#content"); if (el) el.innerHTML = html; }

  function renderAll() {
    const titles = { overview: "人資總覽", staff: "人員名冊", payroll: "薪資核算", attendance: "出勤統計", awards: "獎懲紀錄" };
    const pt = $("#pageTitle");
    if (pt) pt.textContent = titles[STATE.page] || "人資系統";
    renderToolbar();
    if (STATE.page === "overview") renderOverview();
    else if (STATE.page === "staff") renderStaff();
    else if (STATE.page === "payroll") renderPayroll();
    else if (STATE.page === "attendance") renderAttendance();
    else renderAwards();
  }

  /* ------------------------------------------------------------------ 載入 */
  async function loadRules() {
    try {
      const snap = await db.collection("hr_settings").doc("payroll_rules").get();
      if (snap.exists) STATE.rules = mergeRules(snap.data());
    } catch (e) { console.warn("hr rules load failed", e); }
  }
  function mergeRules(d) {
    const out = JSON.parse(JSON.stringify(DEFAULT_RULES));
    if (!d) return out;
    Object.keys(DEFAULT_RULES).forEach((k) => {
      if (k === "leaveDeductionRatio") { Object.assign(out.leaveDeductionRatio, d.leaveDeductionRatio || {}); return; }
      if (d[k] != null && d[k] !== "") out[k] = d[k];
    });
    return out;
  }

  async function loadCommunities() {
    try {
      const snap = await db.collection("communities").get();
      STATE.communities = snap.docs.map((d) => {
        const v = d.data() || {};
        return { id: d.id, name: String(v.name || v.title || v.username || d.id), code: String(v.username || v.code || ""), area: String(v.area || "") };
      }).sort((a, b) => String(a.code || a.name).localeCompare(String(b.code || b.name), "zh-Hant"));
    } catch (e) { console.warn("communities load failed", e); STATE.communities = []; }
  }

  function communityNameOf(cid) {
    const c = STATE.communities.find((x) => String(x.id) === String(cid));
    return c ? c.name : String(cid || "");
  }

  async function loadStaff() {
    const base = db.collection("users");
    const snap = await base.where("role", "in", ["工作", "幹部"]).get();
    let hrSnap = null;
    try { hrSnap = await db.collection("hr_staff").get(); } catch (e) { console.warn("hr_staff load failed", e); }
    STATE.hrMap = {};
    if (hrSnap) hrSnap.forEach((d) => { STATE.hrMap[d.id] = d.data() || {}; });

    STATE.staff = snap.docs.map((d) => {
      const v = d.data() || {};
      const cids = Array.isArray(v.communityIds) && v.communityIds.length
        ? v.communityIds.map(String)
        : (v.community ? [String(v.community)] : []);
      let names = Array.isArray(v.communityNames) ? v.communityNames.map(String).filter(Boolean) : [];
      if (!names.length) names = cids.map((c) => communityNameOf(c)).filter(Boolean);
      const hr = STATE.hrMap[d.id] || null;
      const leaveDate = hr && hr.leaveDate ? String(hr.leaveDate) : "";
      const status = (hr && hr.status) ? String(hr.status) : (leaveDate && leaveDate <= todayKey() ? "leave" : "active");
      return {
        uid: d.id,
        name: String(v.displayName || v.name || v.username || v.email || "—"),
        role: String(v.role || ""),
        category: String(v.category || ""),
        email: String(v.email || ""),
        phone: String(v.phone || ""),
        avatarDataUrl: String(v.avatarDataUrl || ""),
        enabled: v.enabled !== false,
        communityIds: cids,
        communityNames: names,
        hr,
        status,
      };
    }).filter((s) => s.role === "工作" || s.role === "幹部");
    STATE.staff.sort((a, b) => String(a.role).localeCompare(String(b.role)) || String(a.category).localeCompare(String(b.category)) || String(a.name).localeCompare(String(b.name)));
  }

  async function loadPayrollForMonth(mk) {
    STATE.payroll = {};
    STATE.payrollLoadedMonth = mk;
    try {
      const snap = await db.collection("hr_payroll").where("monthKey", "==", mk).get();
      snap.forEach((d) => { const v = d.data() || {}; if (v.uid) STATE.payroll[String(v.uid)] = Object.assign({ _id: d.id }, v); });
    } catch (e) { console.warn("payroll load failed", e); }
  }

  async function loadDutySettings(cid) {
    if (STATE.dutyCache[cid]) return STATE.dutyCache[cid];
    let d = null;
    try {
      const snap = await db.collection("communities").doc(cid).collection("settings").doc("duty").get();
      d = snap.exists ? (snap.data() || {}) : null;
    } catch (e) { /* 略過 */ }
    const merged = {
      workStart: (d && d.workStart) || "08:00",
      workEnd: (d && d.workEnd) || "17:00",
      breakMinutes: d && Number.isFinite(Number(d.breakMinutes)) ? Number(d.breakMinutes) : 60,
      graceMinutes: d && Number.isFinite(Number(d.graceMinutes)) ? Number(d.graceMinutes) : 10,
      otAfterMinutes: d && Number.isFinite(Number(d.otAfterMinutes)) ? Number(d.otAfterMinutes) : 30,
      roleShifts: (d && d.roleShifts) || {},
    };
    STATE.dutyCache[cid] = merged;
    return merged;
  }

  function shiftWindow(duty, category, shiftName) {
    const rs = (duty && duty.roleShifts) || {};
    const list = Array.isArray(rs[category]) ? rs[category] : [];
    const def = list.find((x) => x && String(x.name || "") === String(shiftName || ""));
    const start = (def && def.start) || (duty && duty.workStart) || "08:00";
    const end = (def && def.end) || (duty && duty.workEnd) || "17:00";
    return { start: String(start), end: String(end) };
  }

  /* --------------------------------------------------------- 出勤資料聚合 */
  function newAgg() {
    return { workDays: 0, actualDays: 0, lateCount: 0, earlyCount: 0, lateMin: 0, earlyMin: 0, absentDays: 0, otMin: 0, leaveDays: 0, leaveByType: {}, bonus: 0, fine: 0 };
  }

  /* 取得某月份、某社區的出勤原始資料（打卡、班表、請假） */
  async function fetchCommunityMonth(cid, mk) {
    const r = monthRange(mk);
    const out = { checkins: {}, sched: {}, leaves: {} };
    const tasks = [
      db.collection("communities").doc(cid).collection("duty_checkins").where("workDate", ">=", r.start).where("workDate", "<=", r.end).get()
        .then((snap) => snap.forEach((d) => { const x = d.data() || {}; const dk = String(x.workDate || ""); const uid = String(x.uid || ""); if (dk && uid) (out.checkins[dk] = out.checkins[dk] || {})[uid] = x; })).catch(() => {}),
      db.collection("communities").doc(cid).collection("duty_schedules").where("month", "==", mk).get()
        .then((snap) => snap.forEach((d) => { const x = d.data() || {}; out.sched[String(x.dateKey || d.id)] = x.shifts || {}; })).catch(() => {}),
      db.collection("communities").doc(cid).collection("duty_requests").where("dateKey", ">=", r.start).where("dateKey", "<=", r.end).get()
        .then((snap) => snap.forEach((d) => { const x = d.data() || {}; if (String(x.type || "") === "leave") out.leaves[`${String(x.uid || "")}|${String(x.dateKey || "")}`] = x; })).catch(() => {}),
    ];
    await Promise.all(tasks);
    return out;
  }

  function evalDay(duty, category, shiftName, checkin, dateKey) {
    const win = shiftWindow(duty, category, shiftName);
    const s = hmToMin(win.start);
    const eRaw = hmToMin(win.end);
    const crossDay = s != null && eRaw != null && eRaw <= s;
    const base = new Date(Number(dateKey.slice(0, 4)), Number(dateKey.slice(5, 7)) - 1, Number(dateKey.slice(8, 10)), 0, 0, 0, 0).getTime();
    const startMs = s != null ? base + s * 60000 : null;
    const endMs = eRaw != null ? base + (eRaw + (crossDay ? 1440 : 0)) * 60000 : null;
    const grace = num(duty.graceMinutes);
    const brk = num(duty.breakMinutes);
    const otAfter = num(duty.otAfterMinutes);
    const inMs = msOf(checkin.inAt);
    const outMs = msOf(checkin.outAt);
    const lateMin = (inMs && startMs) ? Math.max(0, Math.round((inMs - startMs) / 60000) - grace) : 0;
    const earlyMin = (outMs && endMs) ? Math.max(0, Math.round((endMs - outMs) / 60000) - grace) : 0;
    const otRaw = (outMs && endMs) ? Math.round((outMs - endMs) / 60000) : 0;
    const otMin = otRaw > otAfter ? otRaw : 0;
    const workMin = (inMs && outMs) ? Math.max(0, Math.round((outMs - inMs) / 60000) - brk) : 0;
    return { lateMin, earlyMin, otMin, workMin };
  }

  async function buildAttendance(mk, opts) {
    const o = opts || {};
    const agg = {};
    const staffList = filteredStaff();
    // 依社區分組
    const byComm = {};
    staffList.forEach((s) => {
      const cids = s.communityIds && s.communityIds.length ? s.communityIds : [];
      if (!cids.length) agg[s.uid] = agg[s.uid] || newAgg();
      cids.forEach((cid) => { (byComm[cid] = byComm[cid] || []).push(s); });
    });
    const days = daysInMonth(mk);
    const today = todayKey();
    for (const cid of Object.keys(byComm)) {
      const duty = await loadDutySettings(cid);
      const data = await fetchCommunityMonth(cid, mk);
      const list = byComm[cid];
      list.forEach((s) => {
        const a = agg[s.uid] || (agg[s.uid] = newAgg());
        days.forEach((dk) => {
          const leave = data.leaves[`${s.uid}|${dk}`];
          if (leave) { a.leaveDays += 1; const lt = String(leave.leaveType || "其他"); a.leaveByType[lt] = (a.leaveByType[lt] || 0) + 1; return; }
          const shift = (data.sched[dk] || {})[s.uid];
          if (!shift) return;
          a.workDays += 1;
          const ci = (data.checkins[dk] || {})[s.uid];
          if (ci && ci.inAt && ci.outAt) {
            a.actualDays += 1;
            const r = evalDay(duty, s.category, shift, ci, dk);
            if (r.lateMin > 0) { a.lateCount += 1; a.lateMin += r.lateMin; }
            if (r.earlyMin > 0) { a.earlyCount += 1; a.earlyMin += r.earlyMin; }
            if (r.otMin > 0) a.otMin += r.otMin;
          } else if (!ci && dk < today) {
            a.absentDays += 1;
          }
        });
      });
    }
    // 未分派社區者仍建立空 agg
    staffList.forEach((s) => { if (!agg[s.uid]) agg[s.uid] = newAgg(); });
    return agg;
  }

  /* -------------------------------------------------------------- 獎懲資料 */
  async function buildAwards(mk) {
    const r = monthRange(mk);
    const byUid = {};
    const list = [];
    const cids = new Set();
    STATE.staff.forEach((s) => (s.communityIds || []).forEach((c) => cids.add(c)));
    for (const cid of cids) {
      try {
        const snap = await db.collection("communities").doc(cid).collection("duty_awards")
          .where("atMs", ">=", new Date(`${r.start}T00:00:00`).getTime())
          .where("atMs", "<=", new Date(`${r.end}T23:59:59`).getTime()).get();
        snap.forEach((d) => {
          const v = d.data() || {};
          const row = {
            id: d.id, communityId: cid, communityName: communityNameOf(cid),
            type: String(v.type || "reward"), level: String(v.level || ""),
            subjectId: String(v.subjectId || ""), subjectName: String(v.subjectName || ""),
            subjectCategory: String(v.subjectCategory || ""),
            atMs: num(v.atMs), atText: String(v.atText || ""),
            reason: String(v.reason || ""), note: String(v.note || ""), amount: num(v.amount),
            reviewStatus: String(v.reviewStatus || "pending"), createdBy: String(v.createdBy || ""),
          };
          list.push(row);
        });
      } catch (e) { console.warn("awards load failed", cid, e); }
    }
    list.sort((a, b) => b.atMs - a.atMs);
    list.forEach((x) => {
      if (x.reviewStatus !== "approved") return;
      if (!byUid[x.subjectId]) byUid[x.subjectId] = { bonus: 0, fine: 0, items: [] };
      byUid[x.subjectId].items.push(x);
      if (x.type === "reward" && x.level === "獎金") byUid[x.subjectId].bonus += x.amount;
      if (x.type === "punish" && x.level === "罰款") byUid[x.subjectId].fine += x.amount;
    });
    return { list, byUid };
  }

  /* -------------------------------------------------------------- 薪資引擎 */
  function computePayroll(s, hr, att, awardInfo) {
    const rules = STATE.rules;
    const pay = (hr && hr.pay) || {};
    const base = num(pay.baseSalary);
    const dutyAllow = num(pay.dutyAllowance);
    const mealAllow = num(pay.mealAllowance);
    const otherAllow = num(pay.otherAllowance);
    const a = att || newAgg();

    const hourly = base / (num(rules.workDaysPerMonth) * num(rules.hoursPerDay) || 240);
    // 加班費：先區分平日／休息日（以日期近似）
    const otHours = a.otMin / 60;
    const otBase = otHours * hourly;
    const avgWeekdayRate = (num(rules.otRateWeekday1) + num(rules.otRateWeekday2)) / 2 || 1.34;
    const otPay = Math.round(otBase * avgWeekdayRate);

    const bonus = num(awardInfo && awardInfo.bonus) + num(pay.monthlyBonus);
    const fullAttEligible = a.lateCount === 0 && a.earlyCount === 0 && a.absentDays === 0 && a.leaveDays === 0 && a.actualDays > 0;
    const fullAtt = fullAttEligible ? num(rules.fullAttendanceBonus) : 0;

    const grossEarn = Math.round(base + dutyAllow + mealAllow + otherAllow + otPay + bonus + fullAtt);

    // 請假扣款
    let leaveDed = 0;
    const dayBase = base / (num(rules.workDaysPerMonth) || 30);
    Object.keys(a.leaveByType || {}).forEach((t) => {
      const days = num(a.leaveByType[t]);
      const ratio = rules.leaveDeductionRatio[t] != null ? num(rules.leaveDeductionRatio[t]) : 1;
      leaveDed += dayBase * days * ratio;
    });
    leaveDed = Math.round(leaveDed);
    const lateDed = Math.round(num(a.lateMin) * num(rules.lateDeductionPerMin) + num(a.earlyMin) * num(rules.earlyDeductionPerMin));
    const absentDed = Math.round(dayBase * num(a.absentDays) * num(rules.absentDeductionRatio));
    const fine = num(awardInfo && awardInfo.fine);

    const labor = num(pay.laborInsurance);
    const health = num(pay.healthInsurance);
    const pension = Math.round(base * (num(pay.laborPensionSelf) / 100));

    const taxable = Math.max(0, grossEarn - labor - health - pension - num(rules.incomeTaxThreshold));
    const incomeTax = Math.round(taxable * num(rules.incomeTaxRate));

    const totalDed = Math.round(leaveDed + lateDed + absentDed + fine + labor + health + pension + incomeTax);
    const netPay = Math.round(grossEarn - totalDed);

    return {
      uid: s.uid, name: s.name, role: s.role, category: s.category,
      communityNames: s.communityNames, communityId: (s.communityIds || [])[0] || "",
      monthKey: STATE.month,
      baseSalary: base, dutyAllowance: dutyAllow, mealAllowance: mealAllow, otherAllowance: otherAllow,
      overtimePay: otPay, overloadAllowance: 0, bonus, fullAttendanceBonus: fullAtt,
      grossEarn,
      leaveDeduction: leaveDed, lateDeduction: lateDed, absentDeduction: absentDed, fineDeduction: fine,
      laborInsurance: labor, healthInsurance: health, laborPension: pension, incomeTax,
      totalDed, netPay,
      att: { workDays: a.workDays, actualDays: a.actualDays, lateCount: a.lateCount, earlyCount: a.earlyCount, absentDays: a.absentDays, otMin: a.otMin, leaveDays: a.leaveDays, leaveByType: a.leaveByType },
      status: "draft",
    };
  }

  /* -------------------------------------------------------------- 篩選邏輯 */
  function filteredStaff() {
    const kw = String(STATE.search || "").trim().toLowerCase();
    return STATE.staff.filter((s) => {
      if (STATE.role !== "all" && s.role !== STATE.role) return false;
      if (STATE.community !== "all") {
        if (STATE.community === "__company__") { if (s.role !== "幹部") return false; }
        else if (!(s.communityIds || []).includes(STATE.community)) return false;
      }
      if (STATE.category !== "all" && s.category !== STATE.category) return false;
      if (STATE.status !== "all" && s.status !== STATE.status) return false;
      if (kw) {
        const hay = [s.name, s.email, s.phone, s.category, s.role, (s.hr && s.hr.employeeNo) || ""].join(" ").toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }

  /* ------------------------------------------------------------------ 工具列 */
  function needsMonth() { return STATE.page === "payroll" || STATE.page === "attendance" || STATE.page === "awards"; }

  function renderToolbar() {
    const tb = $("#hrToolbar");
    if (!tb) return;
    const catOptions = ["all"].concat(Array.from(new Set(STATE.staff.map((s) => s.category).filter(Boolean))));
    const commOptions = [{ v: "all", t: "全部社區／單位" }, { v: "__company__", t: "總公司（幹部）" }]
      .concat(STATE.communities.map((c) => ({ v: c.id, t: `${c.code ? c.code + "・" : ""}${c.name}` })));

    let html = "";
    if (needsMonth()) {
      html += `<div class="hr-field"><label>月份</label><input type="month" id="hrMonth" value="${esc(STATE.month)}" /></div>`;
    }
    if (STATE.page === "staff" || STATE.page === "payroll" || STATE.page === "attendance") {
      html += `<div class="hr-field"><label>角色</label><select id="hrRole">
        <option value="all"${STATE.role === "all" ? " selected" : ""}>全部</option>
        <option value="工作"${STATE.role === "工作" ? " selected" : ""}>工作（社區案場）</option>
        <option value="幹部"${STATE.role === "幹部" ? " selected" : ""}>幹部（總公司）</option>
      </select></div>`;
      html += `<div class="hr-field"><label>社區／單位</label><select id="hrCommunity">${commOptions.map((c) => `<option value="${esc(c.v)}"${STATE.community === c.v ? " selected" : ""}>${esc(c.t)}</option>`).join("")}</select></div>`;
      html += `<div class="hr-field"><label>職別</label><select id="hrCategory">${catOptions.map((c) => `<option value="${esc(c)}"${STATE.category === c ? " selected" : ""}>${c === "all" ? "全部職別" : esc(c)}</option>`).join("")}</select></div>`;
    }
    if (STATE.page === "staff") {
      html += `<div class="hr-field"><label>狀態</label><select id="hrStatus">
        <option value="all"${STATE.status === "all" ? " selected" : ""}>全部</option>
        <option value="active"${STATE.status === "active" ? " selected" : ""}>在職</option>
        <option value="leave"${STATE.status === "leave" ? " selected" : ""}>離職</option>
      </select></div>`;
      html += `<div class="hr-field"><input type="search" id="hrSearch" placeholder="搜尋姓名／員工編號／手機／Email" value="${esc(STATE.search)}" /></div>`;
      html += `<div class="hr-spacer"></div><button class="btn btn-primary" type="button" id="hrToolbarAction">＋ 新增人員</button>`;
    } else if (STATE.page === "payroll") {
      html += `<div class="hr-field"><input type="search" id="hrSearch" placeholder="搜尋姓名／員工編號" value="${esc(STATE.search)}" /></div>`;
      html += `<div class="hr-spacer"></div>
        <button class="btn" type="button" id="hrToolbarAction2">薪資規則</button>
        <button class="btn" type="button" id="hrToolbarAction3">匯出薪資總表</button>
        <button class="btn btn-primary" type="button" id="hrToolbarAction">計算本月薪資</button>`;
    } else if (STATE.page === "attendance") {
      html += `<div class="hr-field"><input type="search" id="hrSearch" placeholder="搜尋姓名／員工編號" value="${esc(STATE.search)}" /></div>`;
      html += `<div class="hr-spacer"></div><button class="btn" type="button" id="hrToolbarAction2">匯出出勤表</button><button class="btn btn-primary" type="button" id="hrToolbarAction">重新讀取出勤</button>`;
    } else if (STATE.page === "awards") {
      html += `<div class="hr-spacer"></div><button class="btn btn-primary" type="button" id="hrToolbarAction">重新讀取獎懲</button>`;
    } else if (STATE.page === "overview") {
      html += `<div class="hr-spacer"></div><button class="btn" type="button" id="hrToolbarAction2">薪資規則設定</button><button class="btn" type="button" id="hrToolbarAction3">前往人員名冊</button>`;
    }
    tb.innerHTML = html;

    const monthEl = $("#hrMonth");
    if (monthEl) monthEl.addEventListener("change", async () => {
      STATE.month = monthEl.value || STATE.month;
      STATE.attendance = null; STATE.awards = null;
      await loadPayrollForMonth(STATE.month);
      renderAll();
    });
    bindSel("#hrRole", (v) => { STATE.role = v; STATE.attendance = null; renderAll(); });
    bindSel("#hrCommunity", (v) => { STATE.community = v; STATE.attendance = null; renderAll(); });
    bindSel("#hrCategory", (v) => { STATE.category = v; renderAll(); });
    bindSel("#hrStatus", (v) => { STATE.status = v; renderAll(); });
    const searchEl = $("#hrSearch");
    if (searchEl) searchEl.addEventListener("input", () => { STATE.search = searchEl.value; if (STATE.page === "staff") renderStaff(); });
    const a1 = $("#hrToolbarAction");
    if (a1) a1.addEventListener("click", onToolbarAction);
    const a2 = $("#hrToolbarAction2");
    if (a2) a2.addEventListener("click", onToolbarAction2);
    const a3 = $("#hrToolbarAction3");
    if (a3) a3.addEventListener("click", onToolbarAction3);
  }

  function bindSel(sel, cb) {
    const el = $(sel);
    if (el) el.addEventListener("change", () => cb(el.value));
  }

  async function onToolbarAction() {
    if (STATE.page === "staff") return openStaffModal(null);
    if (STATE.page === "payroll") return runPayroll();
    if (STATE.page === "attendance") return runAttendance();
    if (STATE.page === "awards") return runAwards();
  }
  async function onToolbarAction2() {
    if (STATE.page === "payroll" || STATE.page === "overview") return openRulesModal();
    if (STATE.page === "attendance") return exportAttendancePdf();
  }
  async function onToolbarAction3() {
    if (STATE.page === "payroll") return exportPayrollPdf();
    if (STATE.page === "overview") return setPage("staff");
  }

  /* -------------------------------------------------------------- 總覽頁面 */
  function renderOverview() {
    const list = STATE.staff;
    const workCount = list.filter((s) => s.role === "工作").length;
    const compCount = list.filter((s) => s.role === "幹部").length;
    const activeCount = list.filter((s) => s.status !== "leave").length;
    const leaveCount = list.filter((s) => s.status === "leave").length;
    const payrollCount = Object.keys(STATE.payroll).length;
    let payrollTotal = 0;
    Object.keys(STATE.payroll).forEach((k) => { payrollTotal += num(STATE.payroll[k].netPay); });

    const catCounts = {};
    list.forEach((s) => { if (s.category) catCounts[s.category] = (catCounts[s.category] || 0) + 1; });
    const catArr = Object.keys(catCounts).map((k) => ({ k, v: catCounts[k] })).sort((a, b) => b.v - a.v);
    const maxCat = Math.max(1, ...catArr.map((x) => x.v));

    const commCounts = {};
    list.forEach((s) => {
      const label = s.role === "幹部" ? "總公司" : ((s.communityNames || [])[0] || "未分派");
      commCounts[label] = (commCounts[label] || 0) + 1;
    });
    const commArr = Object.keys(commCounts).map((k) => ({ k, v: commCounts[k] })).sort((a, b) => b.v - a.v).slice(0, 10);
    const maxComm = Math.max(1, ...commArr.map((x) => x.v));

    setContent(`
      <div class="hr-stats">
        <div class="hr-stat accent"><div class="k">在職總人數</div><div class="v">${activeCount}</div><div class="s">離職 ${leaveCount} 人</div></div>
        <div class="hr-stat blue"><div class="k">工作（社區案場）</div><div class="v">${workCount}</div><div class="s">總幹事／秘書／清潔／機電／保全</div></div>
        <div class="hr-stat"><div class="k">幹部（總公司）</div><div class="v">${compCount}</div><div class="s">督導／課長／襄理／處長等</div></div>
        <div class="hr-stat green"><div class="k">本月薪資實發（已核算）</div><div class="v">${fmtMoney(payrollTotal)}</div><div class="s">${monthLabel(STATE.month)}・已核算 ${payrollCount} 人</div></div>
      </div>

      <div class="hr-table-wrap">
        <div class="hr-card-hd"><div><h2>職別分佈</h2><p>全體工作與幹部人員的職別統計</p></div><span class="hr-pill mute">共 ${list.length} 人</span></div>
        <div class="hr-table-scroll" style="padding:16px;">
          ${catArr.length ? `<div class="hr-bars">${catArr.map((x) => `
            <div class="hr-bar-row">
              <div class="hr-bar-label">${esc(x.k)}</div>
              <div class="hr-bar-track"><div class="hr-bar-fill" style="width:${Math.round((x.v / maxCat) * 100)}%"></div></div>
              <div class="hr-bar-value">${x.v} 人</div>
            </div>`).join("")}</div>` : `<div class="hr-empty">尚無人員資料</div>`}
        </div>
      </div>

      <div class="hr-table-wrap">
        <div class="hr-card-hd"><div><h2>人員分佈（依社區／單位）</h2><p>各社區案場與總公司的人數</p></div></div>
        <div class="hr-table-scroll" style="padding:16px;">
          ${commArr.length ? `<div class="hr-bars">${commArr.map((x) => `
            <div class="hr-bar-row">
              <div class="hr-bar-label">${esc(x.k)}</div>
              <div class="hr-bar-track"><div class="hr-bar-fill blue" style="width:${Math.round((x.v / maxComm) * 100)}%"></div></div>
              <div class="hr-bar-value">${x.v} 人</div>
            </div>`).join("")}</div>` : `<div class="hr-empty">尚無人員資料</div>`}
        </div>
      </div>
    `);
  }

  /* -------------------------------------------------------------- 名冊頁面 */
  function renderStaff() {
    const list = filteredStaff();
    if (!list.length) {
      setContent(`<div class="hr-empty">查無符合條件的人員，請調整篩選條件或新增人員。</div>`);
      return;
    }
    setContent(`
      <div class="hr-cards" id="hrStaffCards"></div>
      <div class="hr-table-wrap" id="hrStaffTableWrap">
        <div class="hr-card-hd"><div><h2>人員名冊</h2><p>共 ${list.length} 人・點擊「編輯」維護人資與薪資設定</p></div></div>
        <div class="hr-table-scroll">
          <table class="hr-table">
            <thead><tr>
              <th>員工編號</th><th>姓名</th><th>角色</th><th>職別</th><th>社區／單位</th>
              <th>到職日</th><th>僱用類型</th><th>狀態</th><th class="num">本薪</th><th class="num">津貼合計</th><th>操作</th>
            </tr></thead>
            <tbody>
              ${list.map((s) => {
                const pay = (s.hr && s.hr.pay) || {};
                const allow = num(pay.dutyAllowance) + num(pay.mealAllowance) + num(pay.otherAllowance);
                return `<tr data-uid="${esc(s.uid)}">
                  <td>${esc((s.hr && s.hr.employeeNo) || "—")}</td>
                  <td><b>${esc(s.name)}</b><div class="hr-sub">${esc(s.phone || s.email || "")}</div></td>
                  <td><span class="hr-pill ${s.role === "幹部" ? "company" : "work"}">${esc(s.role)}</span></td>
                  <td>${esc(s.category || "—")}</td>
                  <td class="wrap">${esc(communityLabel(s))}</td>
                  <td>${esc((s.hr && s.hr.hireDate) || "—")}</td>
                  <td>${esc((s.hr && s.hr.employmentType) || "—")}</td>
                  <td><span class="hr-pill ${s.status === "leave" ? "mute" : "ok"}">${s.status === "leave" ? "離職" : "在職"}</span></td>
                  <td class="num">${pay.baseSalary ? fmtMoney(pay.baseSalary) : "—"}</td>
                  <td class="num">${allow ? fmtMoney(allow) : "—"}</td>
                  <td><button class="btn btn-sm" type="button" data-hr-edit="${esc(s.uid)}">編輯</button></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `);
    const wrap = $("#hrStaffTableWrap");
    const cards = $("#hrStaffCards");
    // 手機直屏：卡片優先
    cards.innerHTML = list.map((s) => {
      const pay = (s.hr && s.hr.pay) || {};
      return `<div class="hr-card">
        <div class="hr-card-top">
          <div class="hr-card-avatar">${s.avatarDataUrl ? `<img src="${esc(s.avatarDataUrl)}" alt="" />` : `<span class="fb">${esc(s.name.slice(0, 1))}</span>`}</div>
          <div style="flex:1;min-width:0;">
            <div class="hr-card-name">${esc(s.name)} <span class="hr-pill ${s.role === "幹部" ? "company" : "work"}">${esc(s.role)}</span></div>
            <div class="hr-card-sub">${esc(s.category || "—")}・${esc(communityLabel(s))}</div>
          </div>
          <button class="btn btn-sm" type="button" data-hr-edit="${esc(s.uid)}">編輯</button>
        </div>
        <div class="hr-kv">
          <div class="k">員工編號</div><div class="v">${esc((s.hr && s.hr.employeeNo) || "—")}</div>
          <div class="k">到職日</div><div class="v">${esc((s.hr && s.hr.hireDate) || "—")}</div>
          <div class="k">本薪</div><div class="v">${pay.baseSalary ? fmtMoney(pay.baseSalary) + " 元" : "未設定"}</div>
          <div class="k">狀態</div><div class="v">${s.status === "leave" ? "離職" : "在職"}</div>
        </div>
      </div>`;
    }).join("");
    // 響應式切換：寬度 >760 顯示表格、否則卡片
    const applyResp = () => {
      const wide = window.innerWidth > 760;
      wrap.style.display = wide ? "" : "none";
      cards.style.display = wide ? "none" : "";
    };
    applyResp();
    window.removeEventListener("resize", STATE._respFn || (() => {}));
    STATE._respFn = applyResp;
    window.addEventListener("resize", applyResp);

    $("#content").addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest("[data-hr-edit]");
      if (b) openStaffModal(b.getAttribute("data-hr-edit"));
    });
  }

  /* ------------------------------------------------------------ 薪資核算頁 */
  function renderPayroll() {
    const list = filteredStaff();
    const rows = list.map((s) => STATE.payroll[s.uid] || null);
    const hasAny = rows.some(Boolean);
    let totalNet = 0, totalGross = 0, totalDed = 0, cnt = 0;
    rows.forEach((r) => { if (r) { totalNet += num(r.netPay); totalGross += num(r.grossEarn); totalDed += num(r.totalDed); cnt += 1; } });

    setContent(`
      <div class="hr-stats">
        <div class="hr-stat"><div class="k">本月應發合計</div><div class="v">${fmtMoney(totalGross)}</div><div class="s">${monthLabel(STATE.month)}</div></div>
        <div class="hr-stat"><div class="k">本月扣款合計</div><div class="v">${fmtMoney(totalDed)}</div><div class="s">勞健保、請假、所得稅等</div></div>
        <div class="hr-stat accent"><div class="k">本月實發合計</div><div class="v">${fmtMoney(totalNet)}</div><div class="s">已核算 ${cnt} / ${list.length} 人</div></div>
      </div>

      <div class="hr-table-wrap">
        <div class="hr-card-hd">
          <div><h2>薪資核算明細</h2><p>依人資薪資設定、出勤紀錄與獎懲紀錄自動核算</p></div>
          <div class="hr-hd-actions">
            <button class="btn btn-sm" type="button" id="hrPaySave" ${hasAny ? "" : "disabled"}>儲存本月薪資</button>
            <button class="btn btn-sm btn-primary" type="button" id="hrPayRun">${hasAny ? "重新核算" : "計算本月薪資"}</button>
          </div>
        </div>
        <div class="hr-table-scroll">
          ${hasAny ? `
          <table class="hr-table">
            <thead><tr>
              <th>姓名</th><th>角色</th><th>職別</th><th>社區／單位</th>
              <th class="num">本薪</th><th class="num">津貼</th><th class="num">加班費</th><th class="num">獎金</th>
              <th class="num">請假扣</th><th class="num">勞健保</th><th class="num">所得稅</th>
              <th class="num">應發</th><th class="num">實發</th><th>狀態</th><th>操作</th>
            </tr></thead>
            <tbody>
              ${rows.map((r) => {
                if (!r) return "";
                const ins = num(r.laborInsurance) + num(r.healthInsurance) + num(r.laborPension);
                const allow = num(r.dutyAllowance) + num(r.mealAllowance) + num(r.otherAllowance);
                const st = PAY_STATUS[r.status] || r.status;
                return `<tr data-uid="${esc(r.uid)}">
                  <td><b>${esc(r.name)}</b></td>
                  <td><span class="hr-pill ${r.role === "幹部" ? "company" : "work"}">${esc(r.role || "")}</span></td>
                  <td>${esc(r.category || "—")}</td>
                  <td class="wrap">${esc((r.communityNames || []).join("、") || (r.role === "幹部" ? "總公司" : "—"))}</td>
                  <td class="num">${fmtMoney(r.baseSalary)}</td>
                  <td class="num">${fmtMoney(allow)}</td>
                  <td class="num">${fmtMoney(r.overtimePay)}</td>
                  <td class="num">${fmtMoney(r.bonus)}</td>
                  <td class="num">${fmtMoney(num(r.leaveDeduction) + num(r.lateDeduction) + num(r.absentDeduction) + num(r.fineDeduction))}</td>
                  <td class="num">${fmtMoney(ins)}</td>
                  <td class="num">${fmtMoney(r.incomeTax)}</td>
                  <td class="num"><b>${fmtMoney(r.grossEarn)}</b></td>
                  <td class="num" style="color:#b71c1c;font-weight:950;">${fmtMoney(r.netPay)}</td>
                  <td><span class="hr-pill ${r.status === "paid" ? "ok" : (r.status === "confirmed" ? "warn" : "mute")}">${esc(st)}</span></td>
                  <td><button class="btn btn-sm" type="button" data-hr-paydetail="${esc(r.uid)}">明細</button></td>
                </tr>`;
              }).join("")}
            </tbody>
            <tfoot><tr>
              <td colspan="11">合計（${cnt} 人）</td>
              <td class="num">${fmtMoney(totalGross)}</td>
              <td class="num">${fmtMoney(totalNet)}</td>
              <td colspan="2"></td>
            </tr></tfoot>
          </table>` : `<div class="hr-empty" style="margin:16px;">本月尚未核算薪資，請按右上角「計算本月薪資」開始。</div>`}
        </div>
      </div>
    `);

    const run = $("#hrPayRun");
    if (run) run.addEventListener("click", runPayroll);
    const save = $("#hrPaySave");
    if (save) save.addEventListener("click", savePayroll);
    $("#content").addEventListener("click", (e) => {
      const b = e.target.closest && e.target.closest("[data-hr-paydetail]");
      if (b) openPayDetail(b.getAttribute("data-hr-paydetail"));
    });
  }

  async function ensureAttendance(force) {
    if (STATE.attendance && STATE.attendanceMonth === STATE.month && !force) return STATE.attendance;
    toast("讀取出勤資料中…");
    STATE.attendance = await buildAttendance(STATE.month);
    STATE.attendanceMonth = STATE.month;
    return STATE.attendance;
  }
  async function ensureAwards(force) {
    if (STATE.awards && STATE.awardsMonth === STATE.month && !force) return STATE.awards;
    toast("讀取獎懲資料中…");
    STATE.awards = await buildAwards(STATE.month);
    STATE.awardsMonth = STATE.month;
    return STATE.awards;
  }

  async function runPayroll() {
    if (STATE.busy) return;
    STATE.busy = true;
    try {
      await ensureAttendance(true);
      const awards = await ensureAwards(true);
      const list = filteredStaff();
      const next = Object.assign({}, STATE.payroll);
      list.forEach((s) => {
        const existing = STATE.payroll[s.uid];
        const computed = computePayroll(s, s.hr, STATE.attendance[s.uid], awards.byUid[s.uid]);
        if (existing) computed.status = existing.status || "draft";
        // 保留已儲存的 _id 以便覆寫
        if (existing && existing._id) computed._id = existing._id;
        next[s.uid] = computed;
      });
      STATE.payroll = next;
      toast(`已完成 ${list.length} 人的薪資核算`);
      renderPayroll();
    } catch (e) {
      console.error(e);
      toast("核算失敗：" + (e && e.message ? e.message : e), true);
    } finally { STATE.busy = false; }
  }

  async function savePayroll() {
    const rows = Object.keys(STATE.payroll).map((k) => STATE.payroll[k]).filter((r) => r && r.monthKey === STATE.month);
    if (!rows.length) { toast("尚無可儲存的薪資資料", true); return; }
    confirmModal(`確定儲存 ${rows.length} 筆本月薪資資料？`, async () => {
      toast("儲存中…");
      const batch = db.batch();
      rows.forEach((r) => {
        const payload = Object.assign({}, r);
        delete payload._id;
        payload.updatedAt = FV.serverTimestamp();
        payload.updatedBy = (STATE.user && STATE.user.email) || "";
        const ref = r._id ? db.collection("hr_payroll").doc(r._id) : db.collection("hr_payroll").doc();
        batch.set(ref, payload, { merge: true });
        r._id = ref.id;
      });
      try {
        await batch.commit();
        toast("薪資資料已儲存");
        renderPayroll();
      } catch (e) {
        console.error(e);
        toast("儲存失敗：" + (e && e.message ? e.message : e), true);
      }
    });
  }

  function openPayDetail(uid) {
    const r = STATE.payroll[uid];
    if (!r) return;
    const ins = num(r.laborInsurance) + num(r.healthInsurance);
    const att = r.att || {};
    const leaveText = Object.keys(att.leaveByType || {}).map((t) => `${t} ${att.leaveByType[t]} 天`).join("、") || "—";
    const body = `
      <div class="hr-pdf-meta" style="font-size:13px;margin-bottom:12px;">
        <span>姓名：<b>${esc(r.name)}</b></span>
        <span>角色：<b>${esc(r.role || "")}</b></span>
        <span>職別：<b>${esc(r.category || "—")}</b></span>
        <span>社區／單位：<b>${esc((r.communityNames || []).join("、") || (r.role === "幹部" ? "總公司" : "—"))}</b></span>
      </div>
      <div class="hr-pay-grid">
        <div class="hr-pay-block earn">
          <h4>應發項目</h4>
          <div class="hr-pay-line"><span class="k">本薪</span><span class="v">${fmtMoney(r.baseSalary)}</span></div>
          <div class="hr-pay-line"><span class="k">職務津貼</span><span class="v">${fmtMoney(r.dutyAllowance)}</span></div>
          <div class="hr-pay-line"><span class="k">伙食津貼</span><span class="v">${fmtMoney(r.mealAllowance)}</span></div>
          <div class="hr-pay-line"><span class="k">其他津貼</span><span class="v">${fmtMoney(r.otherAllowance)}</span></div>
          <div class="hr-pay-line"><span class="k">加班費</span><span class="v">${fmtMoney(r.overtimePay)}</span></div>
          <div class="hr-pay-line"><span class="k">獎金</span><span class="v">${fmtMoney(r.bonus)}</span></div>
          <div class="hr-pay-line"><span class="k">全勤獎金</span><span class="v">${fmtMoney(r.fullAttendanceBonus)}</span></div>
          <div class="hr-pay-line total"><span class="k">應發合計</span><span class="v">${fmtMoney(r.grossEarn)}</span></div>
        </div>
        <div class="hr-pay-block ded">
          <h4>扣款項目</h4>
          <div class="hr-pay-line"><span class="k">請假扣薪</span><span class="v">${fmtMoney(r.leaveDeduction)}</span></div>
          <div class="hr-pay-line"><span class="k">遲到早退扣款</span><span class="v">${fmtMoney(r.lateDeduction)}</span></div>
          <div class="hr-pay-line"><span class="k">曠職扣薪</span><span class="v">${fmtMoney(r.absentDeduction)}</span></div>
          <div class="hr-pay-line"><span class="k">罰款</span><span class="v">${fmtMoney(r.fineDeduction)}</span></div>
          <div class="hr-pay-line"><span class="k">勞保自付</span><span class="v">${fmtMoney(r.laborInsurance)}</span></div>
          <div class="hr-pay-line"><span class="k">健保自付</span><span class="v">${fmtMoney(r.healthInsurance)}</span></div>
          <div class="hr-pay-line"><span class="k">勞退自提</span><span class="v">${fmtMoney(r.laborPension)}</span></div>
          <div class="hr-pay-line"><span class="k">所得稅扣繳</span><span class="v">${fmtMoney(r.incomeTax)}</span></div>
          <div class="hr-pay-line total"><span class="k">扣款合計</span><span class="v">${fmtMoney(r.totalDed)}</span></div>
        </div>
      </div>
      <div class="hr-pay-net"><span class="k">本月實發薪資</span><span class="v">NT$ ${fmtMoney(r.netPay)}</span></div>
      <div style="margin-top:14px;font-size:12.5px;color:#6b7280;line-height:1.8;">
        出勤摘要：應出勤 <b>${att.workDays || 0}</b> 天、實際出勤 <b>${att.actualDays || 0}</b> 天、遲到 <b>${att.lateCount || 0}</b> 次（${att.lateMin || 0} 分）、早退 <b>${att.earlyCount || 0}</b> 次、曠職 <b>${att.absentDays || 0}</b> 天、加班 <b>${fmtMoney2(num(att.otMin) / 60)}</b> 小時<br>
        請假：${esc(leaveText)}
      </div>
    `;
    openModal(`薪資明細｜${r.name}`, body, [
      { label: "產生薪資條 PDF", cls: "btn btn-primary", id: "hrPaySlipBtn" },
      { label: "關閉", cls: "btn", id: "hrPayCloseBtn" },
    ]);
    const slip = $("#hrPaySlipBtn");
    if (slip) slip.addEventListener("click", () => { exportPayslip(uid); });
    const close = $("#hrPayCloseBtn");
    if (close) close.addEventListener("click", closeModal);
  }

  /* ------------------------------------------------------------ 出勤統計頁 */
  async function renderAttendance() {
    if (!STATE.attendance || STATE.attendanceMonth !== STATE.month) {
      setContent(`<div class="hr-loading">讀取出勤資料中…</div>`);
      try { await ensureAttendance(true); } catch (e) { console.error(e); }
    }
    const list = filteredStaff();
    const agg = STATE.attendance || {};
    setContent(`
      <div class="hr-table-wrap">
        <div class="hr-card-hd">
          <div><h2>出勤統計｜${esc(monthLabel(STATE.month))}</h2><p>依班表、打卡與請假紀錄統計（含總公司幹部與社區案場工作人員）</p></div>
          <div class="hr-hd-actions"><button class="btn btn-sm" type="button" id="hrAttExport">匯出出勤表 PDF</button></div>
        </div>
        <div class="hr-table-scroll">
          <table class="hr-table">
            <thead><tr>
              <th>姓名</th><th>角色</th><th>職別</th><th>社區／單位</th>
              <th class="num">應出勤</th><th class="num">實際出勤</th><th class="num">遲到次數</th><th class="num">早退次數</th>
              <th class="num">曠職</th><th class="num">請假</th><th class="num">加班(時)</th>
            </tr></thead>
            <tbody>
              ${list.map((s) => {
                const a = agg[s.uid] || newAgg();
                return `<tr>
                  <td><b>${esc(s.name)}</b></td>
                  <td><span class="hr-pill ${s.role === "幹部" ? "company" : "work"}">${esc(s.role)}</span></td>
                  <td>${esc(s.category || "—")}</td>
                  <td class="wrap">${esc(communityLabel(s))}</td>
                  <td class="num">${a.workDays}</td>
                  <td class="num">${a.actualDays}</td>
                  <td class="num"${a.lateCount ? ' style="color:#b45309;font-weight:900;"' : ""}>${a.lateCount}</td>
                  <td class="num"${a.earlyCount ? ' style="color:#b45309;font-weight:900;"' : ""}>${a.earlyCount}</td>
                  <td class="num"${a.absentDays ? ' style="color:#b71c1c;font-weight:900;"' : ""}>${a.absentDays}</td>
                  <td class="num">${a.leaveDays}</td>
                  <td class="num">${fmtMoney2(a.otMin / 60)}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `);
    const ex = $("#hrAttExport");
    if (ex) ex.addEventListener("click", exportAttendancePdf);
  }

  async function runAttendance() { await ensureAttendance(true); renderAttendance(); }

  /* ------------------------------------------------------------ 獎懲紀錄頁 */
  async function renderAwards() {
    if (!STATE.awards || STATE.awardsMonth !== STATE.month) {
      setContent(`<div class="hr-loading">讀取獎懲資料中…</div>`);
      try { await ensureAwards(true); } catch (e) { console.error(e); }
    }
    const all = (STATE.awards && STATE.awards.list) || [];
    const approved = all.filter((x) => x.reviewStatus === "approved");
    let rewardAmt = 0, punishAmt = 0;
    approved.forEach((x) => { if (x.type === "reward" && x.level === "獎金") rewardAmt += num(x.amount); if (x.type === "punish" && x.level === "罰款") punishAmt += num(x.amount); });
    setContent(`
      <div class="hr-stats">
        <div class="hr-stat green"><div class="k">獎勵金額（已覆核）</div><div class="v">${fmtMoney(rewardAmt)}</div><div class="s">${monthLabel(STATE.month)}</div></div>
        <div class="hr-stat"><div class="k">罰款金額（已覆核）</div><div class="v">${fmtMoney(punishAmt)}</div><div class="s">${monthLabel(STATE.month)}</div></div>
        <div class="hr-stat"><div class="k">單據總數</div><div class="v">${all.length}</div><div class="s">待覆核 ${all.filter((x) => x.reviewStatus !== "approved").length} 筆</div></div>
      </div>

      <div class="hr-table-wrap">
        <div class="hr-card-hd"><div><h2>獎懲紀錄｜${esc(monthLabel(STATE.month))}</h2><p>來自各社區勤務「獎懲」子分頁；僅已覆核通過者計入薪資</p></div></div>
        <div class="hr-table-scroll">
          ${all.length ? `<table class="hr-table">
            <thead><tr><th>日期</th><th>社區</th><th>對象</th><th>職別</th><th>方式</th><th>等級</th><th class="num">金額</th><th>事由</th><th>覆核狀態</th></tr></thead>
            <tbody>
              ${all.map((x) => `<tr>
                <td>${esc((x.atText || "").slice(0, 16))}</td>
                <td class="wrap">${esc(x.communityName)}</td>
                <td><b>${esc(x.subjectName || "—")}</b></td>
                <td>${esc(x.subjectCategory || "—")}</td>
                <td><span class="hr-pill ${x.type === "punish" ? "" : "ok"}">${x.type === "punish" ? "懲罰" : "獎勵"}</span></td>
                <td>${esc(x.level || "—")}</td>
                <td class="num">${x.amount ? fmtMoney(x.amount) : "—"}</td>
                <td class="wrap">${esc(x.reason || "—")}</td>
                <td><span class="hr-pill ${x.reviewStatus === "approved" ? "ok" : "warn"}">${x.reviewStatus === "approved" ? "已覆核" : "待覆核"}</span></td>
              </tr>`).join("")}
            </tbody>
          </table>` : `<div class="hr-empty" style="margin:16px;">本月尚無獎懲紀錄。</div>`}
        </div>
      </div>
    `);
  }

  async function runAwards() { await ensureAwards(true); renderAwards(); }

  /* ------------------------------------------------------- 人員編輯（彈窗） */
  function catOptionsFor(role, selected) {
    const cats = role === "幹部" ? COMPANY_CATS : WORK_CATS;
    return cats.map((c) => `<option value="${esc(c)}"${selected === c ? " selected" : ""}>${esc(c)}</option>`).join("");
  }

  function openStaffModal(uid) {
    const editing = !!uid;
    const s = editing ? STATE.staff.find((x) => x.uid === uid) : null;
    const hr = (s && s.hr) || {};
    const pay = hr.pay || {};
    const commOptions = STATE.communities.map((c) => `<option value="${esc(c.id)}">${esc((c.code ? c.code + "・" : "") + c.name)}</option>`).join("");
    const selectedComms = (s && s.communityIds) || [];
    const body = `
      <form id="hrStaffForm">
        <div class="hr-note" style="margin-bottom:12px;">帳號：<b>${esc(s ? (s.email || s.phone || s.name) : "（新增人員請先於系統後台建立帳號）")}</b></div>
        <div class="hr-seg" style="margin-bottom:14px;">
          <button type="button" data-hr-seg="basic" aria-pressed="true">基本資料</button>
          <button type="button" data-hr-seg="pay" aria-pressed="false">薪資設定</button>
        </div>

        <div data-hr-panel="basic">
          <div class="row">
            <div class="field"><label>姓名</label><input type="text" id="hrF_name" value="${esc(s ? s.name : "")}" ${editing ? "" : "disabled"} /></div>
            <div class="field"><label>員工編號</label><input type="text" id="hrF_empNo" value="${esc(hr.employeeNo || "")}" placeholder="例：W001" /></div>
          </div>
          <div class="row">
            <div class="field"><label>角色</label><select id="hrF_role" ${editing ? "" : ""}>
              <option value="工作"${s && s.role === "工作" ? " selected" : ""}>工作（社區案場）</option>
              <option value="幹部"${s && s.role === "幹部" ? " selected" : ""}>幹部（總公司）</option>
            </select></div>
            <div class="field"><label>職別</label><select id="hrF_category">${catOptionsFor((s && s.role) || "工作", s ? s.category : "")}</select></div>
          </div>
          <div class="row">
            <div class="field"><label>到職日</label><input type="date" id="hrF_hireDate" value="${esc(hr.hireDate || "")}" /></div>
            <div class="field"><label>離職日（選填）</label><input type="date" id="hrF_leaveDate" value="${esc(hr.leaveDate || "")}" /></div>
          </div>
          <div class="row">
            <div class="field"><label>僱用類型</label><select id="hrF_empType">${EMP_TYPES.map((t) => `<option value="${esc(t)}"${hr.employmentType === t ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
            <div class="field"><label>在職狀態</label><select id="hrF_status">
              <option value="active"${(hr.status || "active") === "active" ? " selected" : ""}>在職</option>
              <option value="leave"${hr.status === "leave" ? " selected" : ""}>離職</option>
            </select></div>
          </div>
          <div class="field"><label>服務社區／案場（工作角色可多選）</label>
            <div class="check-grid" id="hrF_comms" style="max-height:180px;overflow:auto;border:1px solid rgba(17,24,39,.1);border-radius:12px;padding:10px;background:#f9fafb;">
              ${commOptions || '<span class="hr-note">尚無社區資料</span>'}
            </div>
          </div>
          <div class="row">
            <div class="field"><label>身分證號</label><input type="text" id="hrF_idNo" value="${esc(hr.idNo || "")}" /></div>
            <div class="field"><label>出生日期</label><input type="date" id="hrF_birth" value="${esc(hr.birthDate || "")}" /></div>
          </div>
          <div class="row">
            <div class="field"><label>緊急聯絡人</label><input type="text" id="hrF_emgName" value="${esc(hr.emergencyContact || "")}" /></div>
            <div class="field"><label>緊急聯絡電話</label><input type="text" id="hrF_emgPhone" value="${esc(hr.emergencyPhone || "")}" /></div>
          </div>
          <div class="field"><label>戶籍地址</label><input type="text" id="hrF_address" value="${esc(hr.address || "")}" /></div>
          <div class="field"><label>備註</label><textarea id="hrF_note" rows="2">${esc(hr.note || "")}</textarea></div>
        </div>

        <div data-hr-panel="pay" hidden>
          <div class="row">
            <div class="field"><label>本薪（月）</label><input type="number" id="hrF_base" value="${esc(pay.baseSalary != null ? pay.baseSalary : "")}" inputmode="numeric" /></div>
            <div class="field"><label>職務津貼</label><input type="number" id="hrF_duty" value="${esc(pay.dutyAllowance != null ? pay.dutyAllowance : "")}" inputmode="numeric" /></div>
          </div>
          <div class="row">
            <div class="field"><label>伙食津貼</label><input type="number" id="hrF_meal" value="${esc(pay.mealAllowance != null ? pay.mealAllowance : "")}" inputmode="numeric" /></div>
            <div class="field"><label>其他津貼</label><input type="number" id="hrF_other" value="${esc(pay.otherAllowance != null ? pay.otherAllowance : "")}" inputmode="numeric" /></div>
          </div>
          <div class="row">
            <div class="field"><label>固定月獎金</label><input type="number" id="hrF_bonus" value="${esc(pay.monthlyBonus != null ? pay.monthlyBonus : "")}" inputmode="numeric" /></div>
            <div class="field"><label>勞退自提（%）</label><input type="number" id="hrF_pension" value="${esc(pay.laborPensionSelf != null ? pay.laborPensionSelf : "")}" inputmode="decimal" /></div>
          </div>
          <div class="row">
            <div class="field"><label>勞保自付額</label><input type="number" id="hrF_labor" value="${esc(pay.laborInsurance != null ? pay.laborInsurance : "")}" inputmode="numeric" /></div>
            <div class="field"><label>健保自付額</label><input type="number" id="hrF_health" value="${esc(pay.healthInsurance != null ? pay.healthInsurance : "")}" inputmode="numeric" /></div>
          </div>
          <div class="row">
            <div class="field"><label>銀行名稱</label><input type="text" id="hrF_bankName" value="${esc(pay.bankName || "")}" /></div>
            <div class="field"><label>銀行帳號</label><input type="text" id="hrF_bankAcct" value="${esc(pay.bankAccount || "")}" /></div>
          </div>
          <div class="hr-note">薪資計算將以「本薪 ÷（每月工日×每日工時）」推估時薪，並依薪資規則計算加班費、請假扣款、勞健保與所得稅。實際自付額可於此欄位手動覆寫。</div>
        </div>
        <div class="status" id="hrStaffStatus" hidden></div>
      </form>
    `;
    openModal(editing ? `編輯人員｜${s.name}` : "新增人員", body, [
      { label: "取消", cls: "btn", id: "hrStaffCancel" },
      { label: "儲存", cls: "btn btn-primary", id: "hrStaffSave" },
    ]);
    const f = $("#hrStaffForm");
    // 角色 → 職別連動
    const roleEl = $("#hrF_role");
    const catEl = $("#hrF_category");
    if (roleEl && catEl) roleEl.addEventListener("change", () => { catEl.innerHTML = catOptionsFor(roleEl.value, ""); });
    // 勾選服務社區
    if (s && s.communityIds) s.communityIds.forEach((cid) => { const cb = f.querySelector(`#hrF_comms input[value="${cssEsc(cid)}"]`); if (cb) cb.checked = true; });
    // 分段切換
    $$("[data-hr-seg]").forEach((b) => b.addEventListener("click", () => {
      $$("[data-hr-seg]").forEach((x) => x.setAttribute("aria-pressed", x === b ? "true" : "false"));
      const which = b.getAttribute("data-hr-seg");
      $$("[data-hr-panel]").forEach((p) => { p.hidden = p.getAttribute("data-hr-panel") !== which; });
    }));
    const cancel = $("#hrStaffCancel");
    if (cancel) cancel.addEventListener("click", closeModal);
    const save = $("#hrStaffSave");
    if (save) save.addEventListener("click", () => saveStaff(uid));
  }

  function cssEsc(v) { return String(v == null ? "" : v).replace(/["\\]/g, "\\$&"); }

  async function saveStaff(uid) {
    if (!uid) { toast("請由系統後台「帳號」建立工作／幹部帳號後，再於此維護人資資料", true); return; }
    const f = $("#hrStaffForm");
    const comms = $$("#hrF_comms input:checked", f).map((el) => el.value);
    const pay = {
      baseSalary: num($("#hrF_base", f).value),
      dutyAllowance: num($("#hrF_duty", f).value),
      mealAllowance: num($("#hrF_meal", f).value),
      otherAllowance: num($("#hrF_other", f).value),
      monthlyBonus: num($("#hrF_bonus", f).value),
      laborPensionSelf: num($("#hrF_pension", f).value),
      laborInsurance: num($("#hrF_labor", f).value),
      healthInsurance: num($("#hrF_health", f).value),
      bankName: String($("#hrF_bankName", f).value || "").trim(),
      bankAccount: String($("#hrF_bankAcct", f).value || "").trim(),
    };
    const payload = {
      uid,
      employeeNo: String($("#hrF_empNo", f).value || "").trim(),
      hireDate: String($("#hrF_hireDate", f).value || ""),
      leaveDate: String($("#hrF_leaveDate", f).value || ""),
      employmentType: String($("#hrF_empType", f).value || ""),
      status: String($("#hrF_status", f).value || "active"),
      role: String($("#hrF_role", f).value || ""),
      category: String($("#hrF_category", f).value || ""),
      communityIds: comms,
      communityNames: comms.map((c) => communityNameOf(c)).filter(Boolean),
      idNo: String($("#hrF_idNo", f).value || "").trim(),
      birthDate: String($("#hrF_birth", f).value || ""),
      emergencyContact: String($("#hrF_emgName", f).value || "").trim(),
      emergencyPhone: String($("#hrF_emgPhone", f).value || "").trim(),
      address: String($("#hrF_address", f).value || "").trim(),
      note: String($("#hrF_note", f).value || "").trim(),
      pay,
      updatedAt: FV.serverTimestamp(),
      updatedBy: (STATE.user && STATE.user.email) || "",
    };
    try {
      await db.collection("hr_staff").doc(uid).set(payload, { merge: true });
      STATE.hrMap[uid] = Object.assign({}, STATE.hrMap[uid] || {}, payload);
      await loadStaff();
      closeModal();
      toast("人資資料已儲存");
      renderAll();
    } catch (e) {
      console.error(e);
      toast("儲存失敗：" + (e && e.message ? e.message : e), true);
    }
  }

  /* ------------------------------------------------------- 薪資規則設定彈窗 */
  function openRulesModal() {
    const r = STATE.rules;
    const lr = r.leaveDeductionRatio || {};
    const body = `
      <form id="hrRulesForm">
        <h4 style="margin:0 0 8px;font-size:14px;font-weight:950;">工時與加班</h4>
        <div class="row">
          <div class="field"><label>每月計薪日數</label><input type="number" id="hrR_workDays" value="${esc(r.workDaysPerMonth)}" /></div>
          <div class="field"><label>每日工時（小時）</label><input type="number" id="hrR_hours" value="${esc(r.hoursPerDay)}" /></div>
        </div>
        <div class="row">
          <div class="field"><label>平日加班倍率（前 2 小時）</label><input type="number" step="0.01" id="hrR_ot1" value="${esc(r.otRateWeekday1)}" /></div>
          <div class="field"><label>平日加班倍率（第 3 小時起）</label><input type="number" step="0.01" id="hrR_ot2" value="${esc(r.otRateWeekday2)}" /></div>
        </div>
        <div class="row">
          <div class="field"><label>加班起算門檻（分）</label><input type="number" id="hrR_otAfter" value="${esc(30)}" disabled /></div>
          <div class="field"><label>全勤獎金</label><input type="number" id="hrR_fullAtt" value="${esc(r.fullAttendanceBonus)}" /></div>
        </div>
        <h4 style="margin:16px 0 8px;font-size:14px;font-weight:950;">扣款規則</h4>
        <div class="row">
          <div class="field"><label>遲到扣款（每分鐘）</label><input type="number" id="hrR_late" value="${esc(r.lateDeductionPerMin)}" /></div>
          <div class="field"><label>早退扣款（每分鐘）</label><input type="number" id="hrR_early" value="${esc(r.earlyDeductionPerMin)}" /></div>
        </div>
        <div class="row">
          <div class="field"><label>曠職扣薪倍數（日薪）</label><input type="number" step="0.1" id="hrR_absent" value="${esc(r.absentDeductionRatio)}" /></div>
          <div class="field"><label>所得稅扣繳率（%）</label><input type="number" step="0.1" id="hrR_taxRate" value="${esc(num(r.incomeTaxRate) * 100)}" /></div>
        </div>
        <h4 style="margin:16px 0 8px;font-size:14px;font-weight:950;">請假扣薪比例（0＝不扣、1＝全扣、0.5＝半薪）</h4>
        <div class="row">
          ${LEAVE_TYPES.map((t) => `<div class="field"><label>${esc(t)}</label><input type="number" step="0.1" id="hrR_leave_${esc(t)}" value="${esc(lr[t] != null ? lr[t] : 0)}" /></div>`).join("")}
        </div>
      </form>
    `;
    openModal("薪資核算規則", body, [
      { label: "取消", cls: "btn", id: "hrRulesCancel" },
      { label: "儲存規則", cls: "btn btn-primary", id: "hrRulesSave" },
    ]);
    const c = $("#hrRulesCancel");
    if (c) c.addEventListener("click", closeModal);
    const sv = $("#hrRulesSave");
    if (sv) sv.addEventListener("click", saveRules);
  }

  async function saveRules() {
    const f = $("#hrRulesForm");
    const ratio = {};
    LEAVE_TYPES.forEach((t) => { ratio[t] = num($(`#hrR_leave_${t}`, f).value); });
    const payload = {
      workDaysPerMonth: num($("#hrR_workDays", f).value) || 30,
      hoursPerDay: num($("#hrR_hours", f).value) || 8,
      otRateWeekday1: num($("#hrR_ot1", f).value) || 1.34,
      otRateWeekday2: num($("#hrR_ot2", f).value) || 1.67,
      fullAttendanceBonus: num($("#hrR_fullAtt", f).value),
      lateDeductionPerMin: num($("#hrR_late", f).value),
      earlyDeductionPerMin: num($("#hrR_early", f).value),
      absentDeductionRatio: num($("#hrR_absent", f).value),
      incomeTaxRate: num($("#hrR_taxRate", f).value) / 100,
      leaveDeductionRatio: ratio,
      updatedAt: FV.serverTimestamp(),
    };
    try {
      await db.collection("hr_settings").doc("payroll_rules").set(payload, { merge: true });
      STATE.rules = mergeRules(Object.assign({}, STATE.rules, payload));
      closeModal();
      toast("薪資規則已儲存");
    } catch (e) {
      console.error(e);
      toast("儲存失敗：" + (e && e.message ? e.message : e), true);
    }
  }

  /* --------------------------------------------------------- 個人資訊彈窗 */
  function openProfileModal() {
    const email = (STATE.user && STATE.user.email) || "—";
    openModal("個人資訊", `
      <div class="hr-kv" style="grid-template-columns:90px 1fr;font-size:13px;">
        <div class="k">帳號</div><div class="v">${esc(email)}</div>
        <div class="k">角色</div><div class="v">系統管理員</div>
        <div class="k">權限</div><div class="v">可觀看與編輯人資系統全部資料</div>
      </div>
    `, [{ label: "關閉", cls: "btn", id: "hrProfileClose" }]);
    const c = $("#hrProfileClose");
    if (c) c.addEventListener("click", closeModal);
  }

  /* ------------------------------------------------------------------ PDF */
  async function loadScriptOnce(url) {
    if (!window.__hrScriptCache) window.__hrScriptCache = {};
    const cache = window.__hrScriptCache;
    if (cache[url]) return cache[url];
    cache[url] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = url; s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { delete cache[url]; reject(new Error("load-failed:" + url)); };
      document.head.appendChild(s);
    });
    return cache[url];
  }

  async function ensurePdfViewer() {
    if (typeof window.openPdfViewer === "function") return;
    try { await loadScriptOnce("js/pdf-viewer-launcher.js?v=5"); } catch (e) { console.warn("pdf viewer loader failed", e); }
  }

  async function renderPdf(innerHtml, filename, opts) {
    const o = opts || {};
    const landscape = o.orientation === "landscape";
    if (!window.html2canvas) await loadScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
    const h2c = window.html2canvas;
    if (!h2c) throw new Error("html2canvas 未載入");
    const host = document.createElement("div");
    host.className = "hr-pdfhost";
    const page = document.createElement("div");
    page.className = "hr-pdfpage";
    const baseW = landscape ? 1123 : 794;
    page.style.width = `${Math.max(baseW, Number(o.pageWidth) || 0)}px`;
    page.innerHTML = innerHtml;
    host.appendChild(page);
    document.body.appendChild(host);
    try {
      const canvas = await h2c(page, { scale: 2, backgroundColor: "#ffffff", useCORS: true, windowWidth: page.scrollWidth });
      const imgData = canvas.toDataURL("image/jpeg", 0.92);
      const mod = await import("https://esm.sh/jspdf@2.5.1");
      const JsPDF = mod && (mod.jsPDF || mod.default);
      if (!JsPDF) throw new Error("jspdf 未載入");
      const pdf = new JsPDF({ orientation: landscape ? "l" : "p", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const ratio = canvas.height / canvas.width;
      const rawH = ratio * pageW;
      let pages = Math.max(1, Math.ceil(rawH / pageH - 0.001));
      let drawW = pageW, drawH = rawH;
      if (pages > 1 && rawH - (pages - 1) * pageH < pageH * 0.5) {
        pages -= 1; drawH = pages * pageH - 2; drawW = drawH / ratio;
        if (drawW > pageW) { drawW = pageW; drawH = drawW * ratio; }
      }
      const offsetX = (pageW - drawW) / 2;
      for (let p = 0; p < pages; p++) { if (p > 0) pdf.addPage(); pdf.addImage(imgData, "JPEG", offsetX, -p * pageH, drawW, drawH); }
      const dataUri = pdf.output("datauristring");
      await ensurePdfViewer();
      if (typeof window.openPdfViewer === "function") { window.openPdfViewer(dataUri, filename); return; }
      const a = document.createElement("a");
      a.href = dataUri; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
    } finally {
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  }

  function pdfHeader(title, meta) {
    return `<div class="hr-pdf-hd">
      <div class="brand"><div class="t1">QAi生活網</div><div class="t2">人資管理系統</div></div>
      <div class="doc-title">${esc(title)}</div>
    </div>
    <div class="hr-pdf-meta">${(meta || []).map((m) => `<span>${m}</span>`).join("")}</div>`;
  }

  async function exportPayslip(uid) {
    const r = STATE.payroll[uid];
    if (!r) { toast("尚無薪資資料", true); return; }
    const ins = num(r.laborInsurance) + num(r.healthInsurance);
    const att = r.att || {};
    const html = `
      <div class="pdf-doc">
        ${pdfHeader("薪資條", [
          `月份：<b>${esc(monthLabel(r.monthKey))}</b>`,
          `列印：${esc(fmtDateTime(new Date()))}`,
        ])}
        <table class="hr-pdf-tbl" style="margin-bottom:14px;">
          <tbody>
            <tr><th style="width:110px;">姓名</th><td>${esc(r.name)}</td><th style="width:110px;">員工職別</th><td>${esc(r.category || "—")}</td></tr>
            <tr><th>角色</th><td>${esc(r.role || "")}</td><th>社區／單位</th><td>${esc((r.communityNames || []).join("、") || (r.role === "幹部" ? "總公司" : "—"))}</td></tr>
          </tbody>
        </table>
        <table class="hr-pdf-tbl">
          <thead><tr><th>應發項目</th><th class="num">金額</th><th>扣款項目</th><th class="num">金額</th></tr></thead>
          <tbody>
            <tr><td>本薪</td><td class="num">${fmtMoney(r.baseSalary)}</td><td>請假扣薪</td><td class="num">${fmtMoney(r.leaveDeduction)}</td></tr>
            <tr><td>職務津貼</td><td class="num">${fmtMoney(r.dutyAllowance)}</td><td>遲到早退扣款</td><td class="num">${fmtMoney(r.lateDeduction)}</td></tr>
            <tr><td>伙食津貼</td><td class="num">${fmtMoney(r.mealAllowance)}</td><td>曠職扣薪</td><td class="num">${fmtMoney(r.absentDeduction)}</td></tr>
            <tr><td>其他津貼</td><td class="num">${fmtMoney(r.otherAllowance)}</td><td>罰款</td><td class="num">${fmtMoney(r.fineDeduction)}</td></tr>
            <tr><td>加班費</td><td class="num">${fmtMoney(r.overtimePay)}</td><td>勞保自付</td><td class="num">${fmtMoney(r.laborInsurance)}</td></tr>
            <tr><td>獎金</td><td class="num">${fmtMoney(r.bonus)}</td><td>健保自付</td><td class="num">${fmtMoney(r.healthInsurance)}</td></tr>
            <tr><td>全勤獎金</td><td class="num">${fmtMoney(r.fullAttendanceBonus)}</td><td>勞退自提</td><td class="num">${fmtMoney(r.laborPension)}</td></tr>
            <tr><td>—</td><td class="num">—</td><td>所得稅扣繳</td><td class="num">${fmtMoney(r.incomeTax)}</td></tr>
            <tr class="total"><td>應發合計</td><td class="num">${fmtMoney(r.grossEarn)}</td><td>扣款合計</td><td class="num">${fmtMoney(r.totalDed)}</td></tr>
          </tbody>
        </table>
        <table class="hr-pdf-tbl" style="margin-top:14px;">
          <tbody><tr class="total"><th style="width:160px;">實發薪資</th><td class="num" style="font-size:16px;">NT$ ${fmtMoney(r.netPay)}</td></tr></tbody>
        </table>
        <div class="hr-pdf-meta" style="margin-top:12px;">
          <span>應出勤 <b>${att.workDays || 0}</b> 天</span><span>實際出勤 <b>${att.actualDays || 0}</b> 天</span>
          <span>遲到 <b>${att.lateCount || 0}</b> 次</span><span>早退 <b>${att.earlyCount || 0}</b> 次</span>
          <span>曠職 <b>${att.absentDays || 0}</b> 天</span><span>請假 <b>${att.leaveDays || 0}</b> 天</span>
          <span>加班 <b>${fmtMoney2(num(att.otMin) / 60)}</b> 小時</span>
        </div>
        <div class="hr-pdf-sign"><div class="sg"><div class="ln">員工簽收</div></div><div class="sg"><div class="ln">核發單位</div></div></div>
        <div class="hr-pdf-foot">本薪資條由 QAi生活網人資管理系統產出</div>
      </div>`;
    try {
      await renderPdf(html, `薪資條_${r.name}_${r.monthKey}.pdf`);
    } catch (e) { console.error(e); toast("產生 PDF 失敗", true); }
  }

  async function exportPayrollPdf() {
    const list = filteredStaff().map((s) => STATE.payroll[s.uid]).filter(Boolean);
    if (!list.length) { toast("尚無薪資資料可匯出", true); return; }
    let g = 0, d = 0, n = 0;
    const bodyRows = list.map((r) => {
      const allow = num(r.dutyAllowance) + num(r.mealAllowance) + num(r.otherAllowance);
      g += num(r.grossEarn); d += num(r.totalDed); n += num(r.netPay);
      return `<tr>
        <td>${esc(r.name)}</td><td>${esc(r.role || "")}</td><td>${esc(r.category || "—")}</td>
        <td>${esc((r.communityNames || []).join("、") || (r.role === "幹部" ? "總公司" : "—"))}</td>
        <td class="num">${fmtMoney(r.baseSalary)}</td><td class="num">${fmtMoney(allow)}</td>
        <td class="num">${fmtMoney(r.overtimePay)}</td><td class="num">${fmtMoney(r.bonus)}</td>
        <td class="num">${fmtMoney(r.totalDed)}</td><td class="num">${fmtMoney(r.grossEarn)}</td><td class="num">${fmtMoney(r.netPay)}</td>
      </tr>`;
    }).join("");
    const html = `
      <div class="pdf-doc">
        ${pdfHeader("薪資核算總表", [`月份：<b>${esc(monthLabel(STATE.month))}</b>`, `人數：<b>${list.length}</b>`, `列印：${esc(fmtDateTime(new Date()))}`])}
        <table class="hr-pdf-tbl">
          <thead><tr><th>姓名</th><th>角色</th><th>職別</th><th>社區／單位</th><th class="num">本薪</th><th class="num">津貼</th><th class="num">加班費</th><th class="num">獎金</th><th class="num">扣款</th><th class="num">應發</th><th class="num">實發</th></tr></thead>
          <tbody>${bodyRows}</tbody>
          <tfoot><tr><td colspan="9">合計</td><td class="num">${fmtMoney(g)}</td><td class="num">${fmtMoney(n)}</td></tr></tfoot>
        </table>
        <div class="hr-pdf-foot">本表由 QAi生活網人資管理系統產出｜扣款合計 ${fmtMoney(d)} 元</div>
      </div>`;
    try { await renderPdf(html, `薪資總表_${STATE.month}.pdf`, { orientation: "landscape", pageWidth: 1200 }); }
    catch (e) { console.error(e); toast("產生 PDF 失敗", true); }
  }

  async function exportAttendancePdf() {
    await ensureAttendance(false);
    const list = filteredStaff();
    const agg = STATE.attendance || {};
    const html = `
      <div class="pdf-doc">
        ${pdfHeader("出勤統計表", [`月份：<b>${esc(monthLabel(STATE.month))}</b>`, `人數：<b>${list.length}</b>`, `列印：${esc(fmtDateTime(new Date()))}`])}
        <table class="hr-pdf-tbl">
          <thead><tr><th>姓名</th><th>角色</th><th>職別</th><th>社區／單位</th><th class="num">應出勤</th><th class="num">實際出勤</th><th class="num">遲到</th><th class="num">早退</th><th class="num">曠職</th><th class="num">請假</th><th class="num">加班(時)</th></tr></thead>
          <tbody>${list.map((s) => { const a = agg[s.uid] || newAgg(); return `<tr>
            <td>${esc(s.name)}</td><td>${esc(s.role)}</td><td>${esc(s.category || "—")}</td>
            <td>${esc(communityLabel(s))}</td><td class="num">${a.workDays}</td><td class="num">${a.actualDays}</td>
            <td class="num">${a.lateCount}</td><td class="num">${a.earlyCount}</td><td class="num">${a.absentDays}</td>
            <td class="num">${a.leaveDays}</td><td class="num">${fmtMoney2(a.otMin / 60)}</td></tr>`; }).join("")}</tbody>
        </table>
        <div class="hr-pdf-foot">本表由 QAi生活網人資管理系統產出</div>
      </div>`;
    try { await renderPdf(html, `出勤統計表_${STATE.month}.pdf`, { orientation: "landscape", pageWidth: 1200 }); }
    catch (e) { console.error(e); toast("產生 PDF 失敗", true); }
  }

  /* ------------------------------------------------------------- 彈窗 / Toast */
  function openModal(title, bodyHtml, buttons) {
    const modal = $("#hrModal");
    if (!modal) return;
    $("#hrModalTitle").textContent = title;
    $("#hrModalBody").innerHTML = bodyHtml;
    $("#hrModalFoot").innerHTML = (buttons || []).map((b) => `<button class="${b.cls}" type="button" id="${b.id}">${esc(b.label)}</button>`).join("");
    modal.hidden = false;
  }
  function closeModal() { const m = $("#hrModal"); if (m) m.hidden = true; }

  function confirmModal(message, onYes) {
    const m = $("#hrConfirm");
    if (!m) { if (window.confirm(message)) onYes(); return; }
    $("#hrConfirmMsg").textContent = message;
    m.hidden = false;
    const yes = $("#hrConfirmYes");
    const no = $("#hrConfirmNo");
    const cleanup = () => { yes.removeEventListener("click", y); no.removeEventListener("click", n); };
    const y = () => { cleanup(); closeConfirm(true); onYes(); };
    const n = () => { cleanup(); closeConfirm(false); };
    yes.addEventListener("click", y);
    no.addEventListener("click", n);
  }
  function closeConfirm() { const m = $("#hrConfirm"); if (m) m.hidden = true; }

  let toastTimer = null;
  function toast(msg, isErr) {
    const el = $("#hrToast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    el.style.background = isErr ? "rgba(220,38,38,.95)" : "rgba(17,24,39,.94)";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }
})();
