(function () {
  "use strict";

  const fbConfig = window.FIREBASE_CONFIG;
  if (!fbConfig) console.error("Missing FIREBASE_CONFIG");
  try { firebase.initializeApp(fbConfig); } catch (e) { console.log("Firebase already initialized:", e); }

  const auth = firebase.auth();
  const db = firebase.firestore();
  try {
    db.settings({
      experimentalAutoDetectLongPolling: true,
      experimentalForceLongPolling: true,
      useFetchStreams: false,
      ignoreUndefinedProperties: true,
    });
  } catch {}

  const WORK_CATEGORIES = ["總幹事", "秘書", "清潔", "機電", "保全", "督導", "課長", "襄理", "處長", "特助", "協理", "行政"];

  const ROLE_META = {
    manager: { category: "總幹事", title: "總幹事" },
    secretary: { category: "秘書", title: "秘書" },
    electrical: { category: "機電", title: "機電" },
    preservation: { category: "保全", title: "保全" },
    company: { category: "幹部", title: "幹部" },
  };

  const DEFAULT_DUTY = {
    workStart: "08:00",
    workEnd: "17:00",
    shifts: ["早班", "晚班"],
    leaveTypes: ["特休", "事假", "病假", "公假", "婚假", "喪假", "產假", "其他"],
    holidayTypes: ["例假", "休假"],
    note: "",
    /* 出勤規則（可由社區 settings/duty 覆寫） */
    breakMinutes: 60,        // 工時扣除的休息分鐘數；0＝不扣（各社區自訂）
    graceMinutes: 10,        // 遲到／早退緩衝分鐘
    otAfterMinutes: 30,      // 超過班別結束幾分鐘才計加班
    punchWindow: { inBefore: 60, inAfter: 120, outBefore: 60, outAfter: 180 },
    guardPunchWindow: { inBefore: 30, inAfter: 60, outBefore: 60, outAfter: 120 },
    needHandover: ["保全"],  // 需上下班交接的職別
  };

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function dateKeyOf(d) {
    const t = d instanceof Date ? d : new Date();
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
  }
  function todayKey() { return dateKeyOf(new Date()); }
  function monthKeyOf(d) {
    const t = d instanceof Date ? d : new Date();
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}`;
  }
  function monthRange(mk) {
    const m = String(mk || monthKeyOf(new Date()));
    return { start: `${m}-01`, end: `${m}-31` };
  }
  function daysInMonth(mk) {
    const parts = String(mk || "").split("-").map((x) => Number(x));
    const y = parts[0], m = parts[1];
    if (!y || !m) return [];
    const n = new Date(y, m, 0).getDate();
    const out = [];
    for (let d = 1; d <= n; d++) out.push(`${y}-${pad2(m)}-${pad2(d)}`);
    return out;
  }
  function weekdayZh(key) {
    const parts = String(key || "").split("-").map((x) => Number(x));
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return "";
    return ["日", "一", "二", "三", "四", "五", "六"][new Date(parts[0], parts[1] - 1, parts[2]).getDay()] || "";
  }
  function fmtDateKey(key) {
    const w = weekdayZh(key);
    return w ? `${key}（${w}）` : String(key || "");
  }
  function toDate(ts) {
    if (!ts) return null;
    if (ts.toDate) return ts.toDate();
    if (ts instanceof Date) return ts;
    const d = new Date(ts);
    return isNaN(d.getTime()) ? null : d;
  }
  function fmtTime(ts) {
    const d = toDate(ts);
    if (!d) return "--:--";
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
  /* 現在時間 HH:MM:SS（每秒更新） */
  let clockTimer = null;
  function fmtClock(d) {
    const t = d instanceof Date ? d : new Date();
    return `${pad2(t.getHours())}:${pad2(t.getMinutes())}:${pad2(t.getSeconds())}`;
  }
  function startClock() {
    const tick = () => {
      const n = document.getElementById("wdClock");
      if (!n) { if (clockTimer) { clearInterval(clockTimer); clockTimer = null; } return; }
      n.textContent = fmtClock(new Date());
    };
    tick();
    if (!clockTimer) clockTimer = setInterval(tick, 1000);
  }
  function fmtDateTime(ts) {
    const d = toDate(ts);
    if (!d) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
  /* 依班別時間判定打卡狀態：正常→ok（綠底）／遲到、早退→bad（紅底） */
  function hmToMin(hm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || "").trim());
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function minOfDay(ts) {
    const d = toDate(ts);
    return d ? d.getHours() * 60 + d.getMinutes() : null;
  }
  function shiftWindow(duty, category, shiftName) {
    const rs = (duty && duty.roleShifts) || {};
    const list = Array.isArray(rs[category]) ? rs[category] : [];
    const def = list.find((x) => x && String(x.name || "") === String(shiftName || ""));
    const start = (def && def.start) || (duty && duty.workStart) || "";
    const end = (def && def.end) || (duty && duty.workEnd) || "";
    return { start: String(start || ""), end: String(end || "") };
  }
  /* ---------- 出勤規則判定 ---------- */
  const STATUS_LABEL = {
    "": "", onDuty: "上班中", normal: "正常", late: "遲到", early: "早退",
    lateEarly: "遲到+早退", noIn: "未打上班", noOut: "未打下班", absent: "曠職", noHandover: "未交接",
  };
  function nonNegNum(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }
  /* 該職別是否需上下班交接（保全） */
  function isHandoverRole(duty, category) {
    const d = duty || DEFAULT_DUTY;
    const list = Array.isArray(d.needHandover) ? d.needHandover : DEFAULT_DUTY.needHandover;
    return list.map((x) => String(x || "").trim()).indexOf(String(category || "").trim()) >= 0;
  }
  /* 該職別適用的打卡有效窗（保全較嚴格） */
  function punchWindowOf(duty, category) {
    const d = duty || DEFAULT_DUTY;
    const key = isHandoverRole(d, category) ? "guardPunchWindow" : "punchWindow";
    const w = Object.assign({}, DEFAULT_DUTY[key], d[key] || {});
    return {
      inBefore: nonNegNum(w.inBefore, 0), inAfter: nonNegNum(w.inAfter, 0),
      outBefore: nonNegNum(w.outBefore, 0), outAfter: nonNegNum(w.outAfter, 0),
    };
  }
  function dateKeyMs(key) {
    const p = String(key || "").split("-").map((x) => Number(x));
    if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return null;
    return new Date(p[0], p[1] - 1, p[2], 0, 0, 0, 0).getTime();
  }
  /* 班別是否跨日（結束時間早於或等於開始時間） */
  function isCrossDayShift(duty, category, shiftName) {
    const win = shiftWindow(duty, category, shiftName);
    const s = hmToMin(win.start);
    const e = hmToMin(win.end);
    return s != null && e != null && e <= s;
  }
  /* 判斷目前時間是否落在班別允許的打卡時間窗內
     type: "in" 上班（含接班）／"out" 下班（含交班）；baseDateKey 為該班別的起始日 */
  function punchWindowCheck(duty, category, shiftName, type, baseDateKey, when) {
    const d = duty || DEFAULT_DUTY;
    const win = shiftWindow(d, category, shiftName);
    const s = hmToMin(win.start);
    const e = hmToMin(win.end);
    if (s == null || e == null) return { ok: true, start: win.start, end: win.end };
    const base = dateKeyMs(baseDateKey || todayKey());
    if (base == null) return { ok: true, start: win.start, end: win.end };
    const startMs = base + s * 60000;
    const endMs = base + (e + (e <= s ? 1440 : 0)) * 60000;
    const w = punchWindowOf(d, category);
    const t = (when instanceof Date ? when : new Date()).getTime();
    const ok = type === "in"
      ? (t >= startMs - w.inBefore * 60000 && t <= startMs + w.inAfter * 60000)
      : (t >= endMs - w.outBefore * 60000 && t <= endMs + w.outAfter * 60000);
    return { ok, start: win.start, end: win.end };
  }
  /* 依班別時間與打卡紀錄判定單日出勤結果
     opts: { dateKey, hasShift, handovered, past } */
  function evalAttendance(duty, category, shiftName, checkin, opts) {
    const d = duty || DEFAULT_DUTY;
    const o = opts || {};
    const c = checkin || {};
    const win = shiftWindow(d, category, shiftName);
    const startMin = hmToMin(win.start);
    const endRaw = hmToMin(win.end);
    const crossDay = startMin != null && endRaw != null && endRaw <= startMin;
    const baseMs = dateKeyMs(o.dateKey || c.workDate || todayKey());
    const hasShift = !!o.hasShift;
    const inAt = c.inAt || null;
    const outAt = c.outAt || null;
    const inMs = inAt ? msOf(inAt) : 0;
    const outMs = outAt ? msOf(outAt) : 0;
    const startMs = (baseMs != null && startMin != null) ? baseMs + startMin * 60000 : null;
    const endMs = (baseMs != null && endRaw != null) ? baseMs + (endRaw + (crossDay ? 1440 : 0)) * 60000 : null;

    const grace = nonNegNum(d.graceMinutes, DEFAULT_DUTY.graceMinutes);
    const brk = nonNegNum(d.breakMinutes, DEFAULT_DUTY.breakMinutes);
    const otAfter = nonNegNum(d.otAfterMinutes, DEFAULT_DUTY.otAfterMinutes);

    const lateMin = (inMs && startMs) ? Math.max(0, Math.round((inMs - startMs) / 60000) - grace) : 0;
    const earlyMin = (outMs && endMs) ? Math.max(0, Math.round((endMs - outMs) / 60000) - grace) : 0;
    const otRaw = (outMs && endMs) ? Math.round((outMs - endMs) / 60000) : 0;
    const otMin = otRaw > otAfter ? otRaw : 0;
    const workMin = (inMs && outMs) ? Math.max(0, Math.round((outMs - inMs) / 60000) - brk) : 0;

    const flags = [];
    let status = "";
    if (hasShift) {
      if (!inAt && !outAt) {
        status = o.past ? "absent" : "";
        if (status) flags.push(STATUS_LABEL.absent);
      } else if (inAt && !outAt) {
        status = "onDuty";
        if (lateMin > 0) flags.push(`遲到 ${lateMin} 分`);
      } else if (!inAt && outAt) {
        status = "noIn";
        flags.push(STATUS_LABEL.noIn);
        if (earlyMin > 0) flags.push(`早退 ${earlyMin} 分`);
      } else {
        const late = lateMin > 0, early = earlyMin > 0;
        status = late && early ? "lateEarly" : (late ? "late" : (early ? "early" : "normal"));
        if (late) flags.push(`遲到 ${lateMin} 分`);
        if (early) flags.push(`早退 ${earlyMin} 分`);
        if (otMin > 0) flags.push(`加班 ${otMin} 分`);
      }
      const noHandover = isHandoverRole(d, category) && outAt && !o.handovered;
      if (noHandover) {
        flags.push(STATUS_LABEL.noHandover);
        if (!status || status === "normal") status = "noHandover";
      }
    }

    const inCls = hasShift && inAt ? (lateMin > 0 ? "bad" : "ok") : "";
    const outCls = hasShift && outAt ? ((earlyMin > 0 || (isHandoverRole(d, category) && !o.handovered)) ? "bad" : "ok") : "";

    return {
      win, hasShift, crossDay, startMin, endMin: endRaw,
      lateMin, earlyMin, otMin, workMin,
      status, statusLabel: STATUS_LABEL[status] || "", flags, inCls, outCls,
    };
  }
  function msOf(ts) {
    const d = toDate(ts);
    return d ? d.getTime() : 0;
  }
  function serverTs() {
    try { return firebase.firestore.FieldValue.serverTimestamp(); } catch { return new Date(); }
  }
  function getParam(k) {
    try { return new URLSearchParams(location.search).get(k) || ""; } catch { return ""; }
  }
  function activeCommunityId() {
    const p = String(getParam("c") || "").trim();
    const stored = String(localStorage.getItem("csp_active_community_v1") || "").trim();
    return p || stored || "";
  }
  // ?c= 可能是社區代號(username)或社區文件 ID；統一解析為文件 ID，
  // 確保與住戶端/管理端寫入的 communities/{docId}/... 路徑一致，才能即時同步勤務資料。
  async function resolveCommunityDocId(key) {
    const k = String(key || "").trim();
    if (!k || k === "default") return k;
    try {
      const byId = await db.collection("communities").doc(k).get();
      if (byId && byId.exists) return k;
    } catch (e) { console.warn("resolve community by id failed", e); }
    try {
      const snap = await db.collection("communities").where("username", "==", k).limit(1).get();
      if (snap && snap.size) return String(snap.docs[0].id || k);
    } catch (e) { console.warn("resolve community by username failed", e); }
    return k;
  }
  function initial(name, email) {
    const s = String(name || email || "工").trim();
    return s ? s.slice(0, 1).toUpperCase() : "工";
  }
  function toast(msg, isErr) {
    const el = document.getElementById("wcToast");
    if (!el) return;
    el.textContent = String(msg || "");
    el.classList.toggle("show", true);
    el.style.background = isErr ? "rgba(220,38,38,.95)" : "rgba(17,24,39,.94)";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.classList.remove("show"); }, 2200);
  }
  function mergedDuty(d) {
    const out = Object.assign({}, DEFAULT_DUTY);
    if (d) {
      if (d.workStart) out.workStart = String(d.workStart);
      if (d.workEnd) out.workEnd = String(d.workEnd);
      if (Array.isArray(d.shifts) && d.shifts.length) out.shifts = d.shifts.slice();
      if (d.roleShifts && typeof d.roleShifts === "object") out.roleShifts = d.roleShifts;
      if (Array.isArray(d.leaveTypes) && d.leaveTypes.length) out.leaveTypes = d.leaveTypes.slice();
      if (Array.isArray(d.holidayTypes) && d.holidayTypes.length) out.holidayTypes = d.holidayTypes.slice();
      if (typeof d.note === "string") out.note = d.note;
      ["breakMinutes", "graceMinutes", "otAfterMinutes"].forEach((k) => {
        const n = Number(d[k]);
        if (Number.isFinite(n) && n >= 0) out[k] = n;
      });
      ["punchWindow", "guardPunchWindow"].forEach((k) => {
        const w = d[k];
        if (w && typeof w === "object") out[k] = Object.assign({}, DEFAULT_DUTY[k], w);
      });
      if (Array.isArray(d.needHandover)) out.needHandover = d.needHandover.map((x) => String(x || "").trim()).filter(Boolean);
    }
    return out;
  }

  /* ---------- subscription registry ---------- */
  let activeUnsubs = [];
  function track(u) { if (typeof u === "function") activeUnsubs.push(u); return u; }
  function teardown() {
    activeUnsubs.forEach((u) => { try { u(); } catch {} });
    activeUnsubs = [];
  }

  /* ---------- firestore refs ---------- */
  function commRef(cid) { return db.collection("communities").doc(String(cid)); }
  function checkinsCol(cid) { return commRef(cid).collection("duty_checkins"); }
  function schedulesCol(cid) { return commRef(cid).collection("duty_schedules"); }
  function requestsCol(cid) { return commRef(cid).collection("duty_requests"); }
  function handoversCol(cid) { return commRef(cid).collection("duty_handovers"); }
  function dutyLogsCol(cid) { return commRef(cid).collection("duty_logs"); }
  function dutyBoardCol(cid) { return commRef(cid).collection("duty_handover_posts"); }
  function dutyActivitiesCol(cid) { return commRef(cid).collection("duty_activities"); }
  function dutySettingRef(cid) { return commRef(cid).collection("settings").doc("duty"); }
  function dutyAwardsCol(cid) { return commRef(cid).collection("duty_awards"); }
  function communityNotificationsCol(cid) { return commRef(cid).collection("notifications"); }
  /* 清潔模組的打卡點紀錄（打卡點紀錄顯示用） */
  function cleanPatrolsCol(cid) { return commRef(cid).collection("clean_patrols"); }

  function subscribeDutySettings(cid, cb) {
    if (!cid) { cb(null); return; }
    track(dutySettingRef(cid).onSnapshot((doc) => {
      cb(doc && doc.exists ? (doc.data() || {}) : null);
    }, (err) => { console.warn("duty settings listen failed", err); cb(null); }));
  }

  // 舊版勤務資料可能寫在「社區代號」路徑下，搬移到社區文件 ID 路徑，
  // 讓本人與管理端都能看到相同資料（僅搬移本人本月紀錄，失敗時靜默略過）。
  async function migrateLegacyDutyData(legacyKey, cid, uid) {
    const legacy = String(legacyKey || "").trim();
    const target = String(cid || "").trim();
    const me = String(uid || "").trim();
    if (!legacy || !target || !me || legacy === target) return;
    const flagKey = `csp_duty_migrated_${target}`;
    try { if (sessionStorage.getItem(flagKey)) return; } catch {}
    const r = monthRange(monthKeyOf(new Date()));
    let checkins = null, requests = null;
    try {
      checkins = await checkinsCol(legacy).where("workDate", ">=", r.start).where("workDate", "<=", r.end).get();
    } catch (e) { console.warn("legacy duty checkins read failed", e); }
    try {
      requests = await requestsCol(legacy).where("dateKey", ">=", r.start).where("dateKey", "<=", r.end).get();
    } catch (e) { console.warn("legacy duty requests read failed", e); }
    try { sessionStorage.setItem(flagKey, "1"); } catch {}
    const batch = db.batch();
    let n = 0;
    const put = (col, snap) => {
      if (!snap || !snap.size) return;
      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.uid || "") !== me) return;
        batch.set(col.doc(String(d.id)), x, { merge: true });
        n += 1;
      });
    };
    put(checkinsCol(target), checkins);
    put(requestsCol(target), requests);
    if (!n) return;
    try { await batch.commit(); console.info(`migrated ${n} legacy duty records`); }
    catch (e) { console.warn("legacy duty migrate failed", e); }
  }

  /* ==================================================================== */
  /* tab factory                                                          */
  /* ==================================================================== */
  function makeTab(def) {
    return function (ctx) {
      const st = {};
      let rootEl = null;
      const rerender = () => { if (rootEl) def.render(rootEl, ctx, st); };
      return {
        html: `<div class="wc-empty">載入中…</div>`,
        bind(el) {
          rootEl = el;
          teardown();
          try { def.render(el, ctx, st); } catch (e) { console.warn("duty tab render failed", e); }
          try { def.subscribe(el, ctx, st, rerender); } catch (e) { console.warn("duty tab subscribe failed", e); }
        },
      };
    };
  }

  /* ==================================================================== */
  /* 打卡                                                                  */
  /* ==================================================================== */
  function monthStats(list, breakMinutes) {
    const brk = nonNegNum(breakMinutes, DEFAULT_DUTY.breakMinutes);
    let days = 0, ms = 0, otMinSum = 0;
    (list || []).forEach((c) => {
      if (!c) return;
      if (c.inAt) days += 1;
      if (c.inAt && c.outAt) {
        if (c.workMin != null) ms += nonNegNum(c.workMin, 0) * 60000;
        else ms += Math.max(0, msOf(c.outAt) - msOf(c.inAt) - brk * 60000);
      }
      otMinSum += nonNegNum(c.otMin, 0);
    });
    return { days, hours: (ms / 3600000).toFixed(1), otHours: (otMinSum / 60).toFixed(1) };
  }

  /* SVG 圖示 */
  const ICO = {
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/></svg>',
    calDay: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/><text x="12" y="17" font-size="9" font-weight="900" text-anchor="middle" fill="currentColor" stroke="none">日</text></svg>',
    clockSmall: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    checkSq: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12l3 3 5-6"/></svg>',
    leave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
    win: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    punchIn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5M15 12H3"/></svg>',
    punchOut: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M14 17l5-5-5-5M19 12H9"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.2a2 2 0 0 0 1.7-.95l.55-.9A1.6 1.6 0 0 1 10.3 3h3.4a1.6 1.6 0 0 1 1.35.75l.55.9A2 2 0 0 0 17.3 6h1.2A2.5 2.5 0 0 1 21 8.5v9A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/><circle cx="12" cy="13" r="3.4"/></svg>',
  };

  function renderPunchTab(root, ctx, st) {
    const act = st.active || { key: todayKey(), data: st.checkin || null, shift: String(st.todayShift || ""), rollover: false };
    const c = act.data || {};
    const inAt = c.inAt || null;
    const outAt = c.outAt || null;
    const onDuty = !!inAt && !outAt;
    const statusCls = onDuty ? "" : (outAt ? "out" : "idle");
    const bigChar = onDuty ? "上" : (outAt ? "下" : "休");
    const statusText = onDuty ? (act.rollover ? "上班中（跨班）" : "上班中") : (outAt ? "已下班" : "尚未打卡");
    const duty = st.duty || DEFAULT_DUTY;
    const guard = isHandoverRole(duty, ctx.category);
    const inLabel = guard ? "接班打卡" : "上班打卡";
    const outLabel = guard ? "交班打卡" : "下班打卡";
    const btnLabel = onDuty ? outLabel : (outAt ? "重新" + inLabel : inLabel);
    const btnIcon = onDuty ? ICO.punchOut : ICO.punchIn;
    const stats = monthStats(st.monthCheckins, duty.breakMinutes);
    const leave = st.todayLeave;
    const leaveTxt = leave
      ? `${leave.leaveType || "請假"}${leave.reason ? "（" + leave.reason + "）" : ""}`
      : "無";
    const shift = act.shift || "未排班";
    const ev = evalAttendance(duty, ctx.category, act.shift || "", c, {
      dateKey: act.key || todayKey(), hasShift: !!act.shift, handovered: !!st.todayHandover,
    });
    const winTxt = ev.win.start && ev.win.end ? `${ev.win.start} ~ ${ev.win.end}` : "—";
    const hd = st.lastHandover || null;
    const hdTxt = hd
      ? `${hd.fromName || "前班"}${hd.shift ? "（" + hd.shift + "）" : ""}`
      : "";
    const monthLabel = monthKeyOf(new Date());

    root.innerHTML = `
      <section class="wc-hero">
        <div class="wc-hero-r1">
          <div class="wc-hero-status">
            <div class="wc-hero-bigcircle ${statusCls}">
              <span class="ch">${bigChar}</span>
              <span class="check">${ICO.check}</span>
            </div>
            <div class="wc-hero-status-text ${statusCls}">
              <span class="k">目前狀態</span>
              <span class="v">${statusText}</span>
              <span class="u"></span>
            </div>
          </div>
          <div class="wc-hero-top">
            <div class="wc-hero-title">
              <div class="t">今日出勤</div>
              <div class="s">今日班表：${esc(shift)}</div>
            </div>
            <div class="wc-hero-clock-badge">${ICO.clock}<span id="wdClock">--:--:--</span></div>
          </div>
        </div>
        <div class="wc-hero-punch">
          <div class="box in"><span class="ico">${ICO.sun}</span><span class="t"><span class="k">${esc(inLabel)}</span><span class="v">${fmtTime(inAt)}</span></span></div>
          <div class="box"><span class="ico">${ICO.moon}</span><span class="t"><span class="k">${esc(outLabel)}</span><span class="v">${fmtTime(outAt)}</span></span></div>
        </div>
        <div class="wc-hero-flags">
          ${ev.flags.map((f) => `<span class="wc-flag${f.indexOf("加班") === 0 ? " ot" : ""}">${esc(f)}</span>`).join("")}
        </div>
        ${guard ? `<div class="wc-hero-hd">
          <span class="k">交接</span>
          <span class="v">${esc(hdTxt || "尚無交班紀錄")}</span>
          ${hd ? `<button type="button" class="wc-mini" data-wd-hdview="1">查看</button>` : ""}
        </div>` : ""}
        <button class="wc-punch ${onDuty ? "out" : ""}" type="button" data-wd-punch="${onDuty ? "out" : "in"}">${btnIcon}<span>${btnLabel}</span></button>
      </section>

      <section class="wc-card wc-stat">
        <div class="wc-stat-hd">
          <div class="t">${ICO.chart}本月出勤統計</div>
          <div class="m">${ICO.cal}<span>${esc(monthLabel)}</span>▾</div>
        </div>
        <div class="wc-stat-bd">
          <div class="wc-info">
            <div class="r"><span class="ico">${ICO.calDay}</span><span class="k">上班天數</span><span class="v red">${stats.days} 天</span></div>
            <div class="r"><span class="ico">${ICO.clockSmall}</span><span class="k">總時數</span><span class="v">${stats.hours} 小時</span></div>
          </div>
        </div>
      </section>

      <section class="wc-card wc-notice">
        <div class="wc-notice-hd">
          <div class="t">${ICO.bell}通知</div>
        </div>
        <div class="wc-notice-bd">
          <div class="wc-notice-empty">尚無通知</div>
        </div>
      </section>
    `;

    const btn = root.querySelector("[data-wd-punch]");
    if (btn) btn.onclick = () => {
      const t = btn.getAttribute("data-wd-punch");
      if (t === "out" && guard) { openHandoverModal(ctx, st, () => doPunch(ctx, "out", btn)); return; }
      doPunch(ctx, t, btn);
    };
    const hb = root.querySelector("[data-wd-hdview]");
    if (hb) hb.onclick = () => openHandoverView(hd);
    startClock();
  }

  /* 打卡定位的地圖縮圖（OSM 圖磚拼貼，中央標記打卡點） */
  function mapThumbHtml(geo) {
    const lat = Number(geo && geo.latitude), lng = Number(geo && geo.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
    const Z = 17, TILE = 256, DISP = TILE * 2, SIZE = 36, N = Math.pow(2, Z);
    const xf = (lng + 180) / 360 * N;
    const latRad = lat * Math.PI / 180;
    const yf = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * N;
    const left = xf * DISP - SIZE / 2, top = yf * DISP - SIZE / 2;
    let imgs = "";
    for (let ty = Math.floor(top / DISP); ty <= Math.floor((top + SIZE - 1) / DISP); ty++) {
      if (ty < 0 || ty >= N) continue;
      for (let tx = Math.floor(left / DISP); tx <= Math.floor((left + SIZE - 1) / DISP); tx++) {
        const wx = ((tx % N) + N) % N;
        imgs += `<img src="https://tile.openstreetmap.org/${Z}/${wx}/${ty}.png" alt="" style="left:${tx * DISP - left}px;top:${ty * DISP - top}px;width:${DISP}px;height:${DISP}px;">`;
      }
    }
    return `<span class="wc-mthumb">${imgs}<i class="wc-mthumb-pin"></i></span>`;
  }

  /* 在彈窗中直接顯示打卡位置地圖 */
  function buildPunchMap(host) {
    const lat = Number(host.dataset.lat), lng = Number(host.dataset.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (typeof L === "undefined" || !L.map) {
      host.classList.add("nomap");
      host.textContent = "地圖元件未載入";
      return;
    }
    const m = L.map(host, { zoomControl: true, scrollWheelZoom: false, attributionControl: false });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(m);
    L.marker([lat, lng], {
      icon: L.divIcon({ className: "", html: '<div class="wc-mmap-pin"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }),
    }).addTo(m);
    m.setView([lat, lng], 17);
    setTimeout(() => { try { m.invalidateSize(); } catch {} }, 120);
  }

  /* 放大檢視打卡的定位／自拍照 */
  function openPunchMedia(st, kind, src, dateVal) {
    const c = src || {};
    const geos = [];
    if (c.inGeo && (c.inGeo.latitude != null || c.inGeo.longitude != null || c.inGeo.distance != null)) geos.push(["上班", c.inGeo, c.inAt]);
    if (c.outGeo && (c.outGeo.latitude != null || c.outGeo.longitude != null || c.outGeo.distance != null)) geos.push(["下班", c.outGeo, c.outAt]);
    const photos = [];
    if (c.inPhoto) photos.push(["上班", String(c.inPhoto), c.inAt]);
    if (c.outPhoto) photos.push(["下班", String(c.outPhoto), c.outAt]);

    const distTxt = (g) => (g.distance != null && Number.isFinite(Number(g.distance)) ? `距離 ${Math.round(Number(g.distance))} 公尺` : "");
    const coordTxt = (g) => (g.latitude != null && g.longitude != null ? `${Number(g.latitude).toFixed(6)}, ${Number(g.longitude).toFixed(6)}` : "");
    const geoRow = ([label, g, ts]) => {
      const lat = Number(g.latitude), lng = Number(g.longitude);
      const hasCoord = Number.isFinite(lat) && Number.isFinite(lng);
      return `
      <div class="wc-mrow">
        <div class="hd"><span class="lb">${label}</span><span class="tm">${esc(fmtTime(ts))}</span></div>
        ${distTxt(g) ? `<div class="kv">${distTxt(g)}</div>` : ""}
        ${coordTxt(g) ? `<div class="kv">${coordTxt(g)}</div>` : '<div class="kv">無座標資料</div>'}
        ${hasCoord ? `<div class="wc-mmap" data-lat="${lat}" data-lng="${lng}"></div>` : ""}
      </div>`;
    };
    const photoRow = ([label, url, ts]) => `
      <div class="wc-mrow">
        <div class="hd"><span class="lb">${label}</span><span class="tm">${esc(fmtTime(ts))}</span></div>
        <img class="wc-mimg" src="${esc(url)}" alt="${label}打卡照片">
      </div>`;

    const title = kind === "loc" ? "打卡定位" : "打卡照片";
    const body = kind === "loc"
      ? (geos.length ? geos.map(geoRow).join("") : '<div class="wc-empty">尚無定位紀錄。</div>')
      : (photos.length ? photos.map(photoRow).join("") : '<div class="wc-empty">尚無打卡照片。</div>');

    const wrap = document.createElement("div");
    wrap.className = "wc-applywrap";
    wrap.innerHTML = `
      <div class="wc-applycard" role="dialog" aria-modal="true" aria-label="${title}">
        <div class="wc-applyhd">
          <div class="t">${title}　${esc(fmtDateKey(dateVal || todayKey()))}</div>
          <button type="button" class="wc-applyclose" data-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-applybd">${body}</div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.querySelectorAll(".wc-mmap").forEach(buildPunchMap);
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const close = () => {
      document.removeEventListener("keydown", onKey);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
    };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    wrap.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
    document.addEventListener("keydown", onKey);
  }

  /* 決定目前要操作／顯示的打卡紀錄：今日未結案優先；否則若前一日為跨日班且未下班，沿用前一日 */
  function syncActive(ctx, st) {
    const duty = st.duty || DEFAULT_DUTY;
    const tk = todayKey();
    const prevKey = shiftDateKey(tk, -1);
    const t = st.checkin || null;
    if (t && t.inAt && !t.outAt) {
      st.active = { key: tk, data: t, shift: String(st.todayShift || ""), rollover: false };
      return;
    }
    const p = st.prevCheckin || null;
    const pShift = String(st.prevShift || "");
    if (p && p.inAt && !p.outAt && pShift && isCrossDayShift(duty, ctx.category, pShift)) {
      st.active = { key: prevKey, data: p, shift: pShift, rollover: true };
      return;
    }
    st.active = { key: tk, data: t, shift: String(st.todayShift || ""), rollover: false };
  }

  function subscribePunchTab(root, ctx, st, rerender) {
    ctx.__punchUi = { st, rerender };
    const rerenderAll = () => { try { syncActive(ctx, st); } catch (e) { console.warn("sync active failed", e); } rerender(); };
    ctx.__punchUi.rerender = rerenderAll;
    subscribeDutySettings(ctx.communityId, (d) => { st.duty = mergedDuty(d); rerenderAll(); });
    if (!ctx.communityId) return;
    const tk = todayKey();
    const prevKey = shiftDateKey(tk, -1);

    track(checkinsCol(ctx.communityId).doc(`${ctx.uid}_${tk}`).onSnapshot((doc) => {
      st.checkin = doc && doc.exists ? (doc.data() || {}) : null;
      rerenderAll();
    }, (err) => { console.warn("duty checkin listen failed", err); st.checkin = null; rerenderAll(); }));

    /* 前一日紀錄：供跨日班（保全夜班）下班打卡沿用 */
    track(checkinsCol(ctx.communityId).doc(`${ctx.uid}_${prevKey}`).onSnapshot((doc) => {
      st.prevCheckin = doc && doc.exists ? (doc.data() || {}) : null;
      rerenderAll();
    }, (err) => { console.warn("duty prev checkin listen failed", err); st.prevCheckin = null; rerenderAll(); }));

    track(schedulesCol(ctx.communityId).doc(tk).onSnapshot((doc) => {
      const d = doc && doc.exists ? (doc.data() || {}) : {};
      const shifts = d.shifts || {};
      st.todayShift = String(shifts[ctx.uid] || "");
      rerenderAll();
    }, (err) => { console.warn("duty schedule listen failed", err); st.todayShift = ""; rerenderAll(); }));

    track(schedulesCol(ctx.communityId).doc(prevKey).onSnapshot((doc) => {
      const d = doc && doc.exists ? (doc.data() || {}) : {};
      const shifts = d.shifts || {};
      st.prevShift = String(shifts[ctx.uid] || "");
      rerenderAll();
    }, (err) => { console.warn("duty prev schedule listen failed", err); st.prevShift = ""; rerenderAll(); }));

    const r = monthRange(monthKeyOf(new Date()));
    track(checkinsCol(ctx.communityId).where("workDate", ">=", r.start).where("workDate", "<=", r.end).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.uid) === String(ctx.uid)) list.push(x);
      });
      st.monthCheckins = list;
      rerender();
    }, (err) => { console.warn("duty month checkins listen failed", err); st.monthCheckins = []; rerender(); }));

    track(requestsCol(ctx.communityId).where("dateKey", "==", tk).onSnapshot((snap) => {
      let found = null;
      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.uid) === String(ctx.uid) && String(x.type) === "leave") found = x;
      });
      st.todayLeave = found;
      rerender();
    }, (err) => { console.warn("duty today leave listen failed", err); st.todayLeave = null; rerender(); }));

    /* 交接紀錄：本人的交班單（今日／跨班前一日）與前班留下的交接單（保全） */
    track(handoversCol(ctx.communityId).where("workDate", "in", [tk, prevKey]).onSnapshot((snap) => {
      let mine = null, last = null;
      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.fromUid) === String(ctx.uid)) mine = x;
        else if (!last || String(x.at || "") > String(last.at || "")) last = x;
      });
      st.todayHandover = mine;
      st.lastHandover = last;
      rerender();
    }, (err) => { console.warn("duty handover listen failed", err); st.todayHandover = null; st.lastHandover = null; rerender(); }));
  }

  /* ==================================================================== */
  /* 打卡紀錄                                                              */
  /* ==================================================================== */
  function recordRow(c) {
    const x = c || {};
    const done = !!(x.inAt && x.outAt);
    const tag = done ? "已完成" : (x.inAt ? "上班中" : "未完成");
    const flags = [];
    if (nonNegNum(x.lateMin, 0) > 0) flags.push(`遲到 ${x.lateMin} 分`);
    if (nonNegNum(x.earlyMin, 0) > 0) flags.push(`早退 ${x.earlyMin} 分`);
    if (String(x.status || "") === "noHandover") flags.push("未交接");
    if (String(x.status || "") === "noIn") flags.push("未打上班");
    if (String(x.status || "") === "absent") flags.push("曠職");
    const extras = [];
    if (nonNegNum(x.otMin, 0) > 0) extras.push(`加班 ${x.otMin} 分`);
    if (done && x.workMin != null) extras.push(`工時 ${(nonNegNum(x.workMin, 0) / 60).toFixed(1)} 小時`);
    const selfie = String(x.outPhoto || x.inPhoto || "");
    const geoInfo = x.outGeo || x.inGeo || null;
    const hasGeo = !!(geoInfo && (geoInfo.latitude != null || geoInfo.longitude != null || geoInfo.distance != null));
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(fmtDateKey(x.workDate))}</div>
          <span class="wc-tag ${done && !flags.length ? "done" : ""}">${tag}</span>
        </div>
        <div class="time">上班 ${esc(fmtTime(x.inAt))}　·　下班 ${esc(fmtTime(x.outAt))}</div>
        <div class="wc-hero-flags">
          ${flags.concat(extras).map((f) => `<span class="wc-flag${f.indexOf("加班") === 0 ? " ot" : ""}">${esc(f)}</span>`).join("")}
          <div class="wc-hero-quick">
            <button type="button" class="wc-quick${hasGeo ? " on" : ""}" data-wd-loc="1" aria-label="查看打卡定位" title="打卡定位">${hasGeo ? mapThumbHtml(geoInfo) : ICO.pin}</button>
            <button type="button" class="wc-quick" data-wd-selfie="1" aria-label="查看打卡照片" title="打卡照片">${selfie ? `<img src="${esc(selfie)}" alt="">` : ICO.camera}</button>
          </div>
        </div>
      </div>`;
  }

  /* 打卡點紀錄：清潔重點的勾選圖示（已勾選為綠色打勾、未勾選為紅色 X） */
  const IC_PT_OK = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style="flex:0 0 auto;"><path d="M20 6.5L9.2 17.3 4 12.1" fill="none" stroke="#16a34a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const IC_PT_NO = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style="flex:0 0 auto;"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="#dc2626" stroke-width="3.2" stroke-linecap="round"/></svg>';

  /* 該打卡點設定的全部清潔重點，並標示本筆紀錄是否已勾選 */
  function patrolPoints(p, locs) {
    const rec = Array.isArray(p.points) ? p.points.map((s) => String(s || "").trim()).filter(Boolean) : [];
    let all = Array.isArray(p.allPoints) ? p.allPoints.map((s) => String(s || "").trim()).filter(Boolean) : [];
    if (!all.length) {
      const cfg = (locs || {})[String(p.locationId || "")];
      if (Array.isArray(cfg) && cfg.length) all = cfg.map((s) => String(s || "").trim()).filter(Boolean);
    }
    if (!all.length) all = rec.slice();
    rec.forEach((x) => { if (all.indexOf(x) < 0) all.push(x); });
    return all.map((x) => ({ name: x, on: rec.indexOf(x) >= 0 }));
  }

  /* 打卡點紀錄的執行人姓名：優先取紀錄存的 name，其次本人姓名，最後以 uid 反查使用者 */
  const recordUserNames = {};
  function recordWho(p, ctx) {
    const x = p || {};
    const n = String(x.name || "").trim();
    if (n) return n;
    const uid = String(x.uid || "").trim();
    if (!uid) return "";
    if (ctx && String(ctx.uid || "") === uid && ctx.userName) return String(ctx.userName).trim();
    return String(recordUserNames[uid] || "").trim();
  }
  /* 補齊紀錄中缺少姓名的使用者（以 uid 反查 users 集合）；有補到資料時回傳 true */
  async function hydrateRecordUsers(list, ctx) {
    const need = [];
    (Array.isArray(list) ? list : []).forEach((p) => {
      const x = p || {};
      if (String(x.name || "").trim()) return;
      const uid = String(x.uid || "").trim();
      if (!uid) return;
      if (ctx && String(ctx.uid || "") === uid) return;
      if (recordUserNames[uid] || need.indexOf(uid) >= 0) return;
      need.push(uid);
    });
    if (!need.length) return false;
    let changed = false;
    for (const uid of need) {
      try {
        const snap = await db.collection("users").doc(uid).get();
        if (snap && snap.exists) {
          const u = snap.data() || {};
          const nm = String(u.displayName || u.name || u.fullName || "").trim();
          if (nm) { recordUserNames[uid] = nm; changed = true; }
        }
      } catch (e) { /* 個別查詢失敗不影響其他紀錄 */ }
    }
    return changed;
  }

  /* 打卡點紀錄（本人當日完成的打卡點）：點位、時間、清潔重點與照片 */
  function patrolRecordRow(p, idx, locs, ctx) {
    const x = p || {};
    const pts = patrolPoints(x, locs);
    const ts = x.updatedAt || x.createdAt || null;
    const photo = String(x.photo || "");
    const who = recordWho(x, ctx);
    const d = toDate(ts);
    const when = d ? `${fmtDateKey(dateKeyOf(d))} ${fmtTime(ts)}` : "";
    return `
      <div class="wc-item wc-rec">
        <div class="row1">
          <div class="loc">${esc(x.locationName || "打卡點")}${x.zone ? `<span class="zone">${esc(x.zone)}</span>` : ""}</div>
          <div class="meta">
            <span class="wc-tag done">已完成</span>
            ${photo ? `<button type="button" class="wc-photo-btn" data-wd-photo="${Number(idx) || 0}" aria-label="查看清潔照片" title="查看清潔照片"><img src="${esc(photo)}" alt="清潔照片" /></button>` : ""}
          </div>
        </div>
        ${when ? `<div class="time">${esc(when)}${who ? `<span class="who">執行人：${esc(who)}</span>` : ""}</div>` : ""}
        ${pts.length ? `<div class="note">清潔重點${pts.map((l) => `<div class="pt ${l.on ? "on" : "off"}">${l.on ? IC_PT_OK : IC_PT_NO}<span>${esc(l.name)}</span></div>`).join("")}</div>` : ""}
      </div>`;
  }

  /* 清潔照片：小圖示按下後以彈跳視窗顯示原圖 */
  function openPhotoViewer(src) {
    const s = String(src || "");
    if (!s) return;
    const old = document.getElementById("wdPhotoView");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    const wrap = document.createElement("div");
    wrap.id = "wdPhotoView";
    wrap.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(17,24,39,.82);display:flex;align-items:center;justify-content:center;padding:18px;";
    wrap.innerHTML = `<button type="button" class="wc-photo-close" aria-label="關閉" title="關閉">×</button><img src="${esc(s)}" alt="清潔照片" style="max-width:100%;max-height:86dvh;border-radius:14px;display:block;box-shadow:0 12px 40px rgba(0,0,0,.45);" />`;
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", close);
    const xb = wrap.querySelector(".wc-photo-close");
    if (xb) xb.addEventListener("click", (e) => { e.stopPropagation(); close(); });
    document.body.appendChild(wrap);
  }

  /* 目前檢視日期（預設當日） */
  function recDateKey(st) {
    const v = String((st && st.recDate) || "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : todayKey();
  }
  function shiftDateKey(key, delta) {
    const p = String(key || "").split("-").map((x) => Number(x));
    const d = new Date(p[0], (p[1] || 1) - 1, p[2] || 1);
    d.setDate(d.getDate() + Number(delta || 0));
    return dateKeyOf(d);
  }

  function renderRecordTab(root, ctx, st) {
    const subs = [
      { key: "checkin", label: "打卡" },
      { key: "schedule", label: "班表" },
    ].filter((s) => isPermEnabled("record." + s.key));
    if (!subs.some((s) => s.key === st.recSub)) st.recSub = subs.length ? subs[0].key : "";
    root.innerHTML = `
      <div class="wc-subtabs wc-subtabs-fixed" role="tablist" aria-label="紀錄子分頁">
        ${subs.map((s) => `<button class="wc-subtab" type="button" role="tab" data-wd-recsub="${s.key}"${st.recSub === s.key ? ' aria-current="page"' : ""}>${s.label}</button>`).join("")}
      </div>
      <div id="wdRecPane"></div>
    `;
    root.querySelectorAll("[data-wd-recsub]").forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute("data-wd-recsub");
        if (k === st.recSub) return;
        st.recSub = k;
        renderRecordTab(root, ctx, st);
      };
    });
    const pane = root.querySelector("#wdRecPane");
    if (!pane) return;
    if (!subs.length) {
      pane.innerHTML = `<section class="wc-card"><div class="wc-empty">此分類未開放任何子分頁，請聯絡社區管理員。</div></section>`;
      return;
    }
    if (st.recSub === "schedule") {
      st.schedView = st.schedView === "cal" ? "cal" : "list";
      pane.innerHTML = scheduleCardHtml(st);
      bindScheduleCard(pane, st, ctx, {
        onMonth: (mk) => {
          st.schedMonth = mk;
          watchScheduleMonth(ctx.communityId, ctx.uid, st, st.rerenderAll);
          if (typeof st.rerenderAll === "function") st.rerenderAll();
        },
        onView: (v) => {
          st.schedView = v;
          if (typeof st.rerenderAll === "function") st.rerenderAll();
        },
      });
      return;
    }
    renderCheckinPane(pane, ctx, st);
  }

  function renderCheckinPane(root, ctx, st) {
    const key = recDateKey(st);
    const today = todayKey();
    const day = st.recordDay || null;
    const has = !!(day && (day.inAt || day.outAt));
    const recPatrols = Array.isArray(st.recordPatrols) ? st.recordPatrols : [];
    const locTotal = st.cleanLocs ? Object.keys(st.cleanLocs).length : 0;
    root.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div><h2>打卡紀錄</h2></div>
        </div>
        <div class="wc-field">
          <label>日期</label>
          <div class="wc-datebar">
            <button type="button" class="wc-date-arrow" id="wdRecPrev" aria-label="前一日">‹</button>
            <button type="button" class="wc-date-view" id="wdRecDateBtn" aria-label="選擇日期">${esc(key)}</button>
            <button type="button" class="wc-date-arrow" id="wdRecNext" aria-label="後一日"${key >= today ? " hidden" : ""}>›</button>
          </div>
        </div>
        ${has ? `<div class="wc-list">${recordRow(day)}</div>` : ""}
        ${recPatrols.length ? `
        <div class="hd" style="margin-top:14px;margin-bottom:8px;">
          <div><h2>打卡點紀錄</h2><p>社區當日完成的打卡點</p></div>
          <span class="wc-tag done">${recPatrols.length} / ${locTotal}</span>
        </div>
        <div class="wc-list">${recPatrols.map((p, i) => patrolRecordRow(p, i, st.cleanLocs, ctx)).join("")}</div>` : ""}
        ${!has && !recPatrols.length ? `<div class="wc-empty">此日期尚無打卡紀錄。</div>` : ""}
      </section>
    `;
    const go = (k) => { st.recDate = k; if (typeof st.reloadRecord === "function") st.reloadRecord(); };
    const prev = root.querySelector("#wdRecPrev");
    if (prev) prev.onclick = () => go(shiftDateKey(key, -1));
    const next = root.querySelector("#wdRecNext");
    if (next) next.onclick = () => { const k = shiftDateKey(key, 1); go(k > today ? today : k); };
    const view = root.querySelector("#wdRecDateBtn");
    if (view) view.onclick = () => openRecordDatePicker(ctx, st, go);
    const lb = root.querySelector("[data-wd-loc]");
    if (lb) lb.onclick = () => openPunchMedia(st, "loc", day, key);
    const sb = root.querySelector("[data-wd-selfie]");
    if (sb) sb.onclick = () => openPunchMedia(st, "selfie", day, key);
    root.querySelectorAll("[data-wd-photo]").forEach((b) => {
      b.onclick = () => {
        const rec = recPatrols[Number(b.getAttribute("data-wd-photo")) || 0];
        if (rec) openPhotoViewer(rec.photo);
      };
    });
  }

  /* 通用日期選擇彈窗：有紀錄的日期以顏色標示；onlyMarked 為 true 時僅有紀錄的日期可點選 */
  function openDayPicker(opts) {
    const o = opts || {};
    const today = todayKey();
    const selected = String(o.selected || today);
    const marksOf = typeof o.marksOf === "function" ? o.marksOf : () => Promise.resolve(new Set());
    const onPick = typeof o.onPick === "function" ? o.onPick : () => {};
    const onlyMarked = o.onlyMarked === true;
    const hint = String(o.hint || "");
    let month = selected.slice(0, 7);

    const wrap = document.createElement("div");
    wrap.className = "wc-datewrap";
    wrap.innerHTML = `<div class="wc-datecard"><div class="wc-dateloading">載入中…</div></div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const card = wrap.querySelector(".wc-datecard");

    const paint = (set) => {
      const p = month.split("-").map((x) => Number(x));
      const y = p[0], m = p[1];
      const startDow = new Date(y, m - 1, 1).getDay();
      const daysIn = new Date(y, m, 0).getDate();
      let cells = "";
      for (let i = 0; i < startDow; i++) cells += "<div></div>";
      for (let d = 1; d <= daysIn; d++) {
        const dayKey = `${y}-${pad2(m)}-${pad2(d)}`;
        if (dayKey > today) { cells += "<div></div>"; continue; }
        const hasRec = set.has(dayKey);
        const isSel = dayKey === selected;
        const isTod = dayKey === today;
        const pickable = !onlyMarked || hasRec;
        const bg = isSel ? "#d32f2f" : (hasRec ? "#fee2e2" : "#f3f4f6");
        const fg = isSel ? "#fff" : (hasRec ? "#b91c1c" : "#cbd5e1");
        const ring = isTod && !isSel ? "box-shadow:inset 0 0 0 2px rgba(211,47,47,.5);" : "";
        const dot = hasRec && !isSel ? `<span style="display:block;width:5px;height:5px;border-radius:50%;background:#d32f2f;margin:2px auto 0;"></span>` : "";
        cells += `<button type="button" data-day="${dayKey}"${pickable ? "" : " disabled"} style="height:40px;border:0;background:${bg};color:${fg};border-radius:10px;font-size:15px;font-weight:${pickable || isSel ? 900 : 700};cursor:${pickable ? "pointer" : "not-allowed"};${ring}">${d}${dot}</button>`;
      }
      const canNext = month < today.slice(0, 7);
      card.innerHTML = `
        <div class="wc-datehead">
          <button type="button" class="wc-date-arrow" data-nv="-1" aria-label="上個月">‹</button>
          <div class="wc-dateym">${y} 年 ${m} 月</div>
          <button type="button" class="wc-date-arrow" data-nv="1" aria-label="下個月"${canNext ? "" : " disabled"}>›</button>
        </div>
        <div class="wc-dateweek">${["日", "一", "二", "三", "四", "五", "六"].map((w) => `<div>${w}</div>`).join("")}</div>
        <div class="wc-dategrid">${cells}</div>
        <div class="wc-datefoot">
          <span>${esc(hint)}</span>
          <div>
            <button type="button" class="wc-date-today" data-today="1">今天</button>
            <button type="button" class="wc-date-close" data-close="1">關閉</button>
          </div>
        </div>
      `;
      card.querySelectorAll("[data-nv]").forEach((b) => {
        b.onclick = () => {
          if (b.disabled) return;
          const p2 = month.split("-").map((x) => Number(x));
          const nd = new Date(p2[0], p2[1] - 1 + (Number(b.getAttribute("data-nv")) || 0), 1);
          const nm = `${nd.getFullYear()}-${pad2(nd.getMonth() + 1)}`;
          if (nm > today.slice(0, 7)) return;
          month = nm;
          Promise.resolve(marksOf(nm)).then((s) => { if (wrap.parentNode) paint(s || new Set()); });
        };
      });
      card.querySelectorAll("[data-day]").forEach((b) => {
        b.onclick = () => { if (b.disabled) return; close(); onPick(b.getAttribute("data-day")); };
      });
      const tb = card.querySelector("[data-today]");
      if (tb) tb.onclick = () => { close(); onPick(today); };
      const cb = card.querySelector("[data-close]");
      if (cb) cb.onclick = close;
    };

    Promise.resolve(marksOf(month)).then((set) => { if (wrap.parentNode) paint(set || new Set()); });
  }

  /* 打卡紀錄日期選擇：只列出有打卡紀錄的日期，且不顯示今日之後 */
  function openRecordDatePicker(ctx, st, onPick) {
    const marks = st.calMarks || (st.calMarks = {});
    const marksOf = (mk) => (marks[mk] instanceof Set
      ? Promise.resolve(marks[mk])
      : loadRecordMarks(ctx, mk).then((set) => { marks[mk] = set; return set; }));
    openDayPicker({
      selected: recDateKey(st),
      marksOf,
      onlyMarked: true,
      hint: "● 僅有打卡紀錄的日期可點選",
      onPick,
    });
  }

  function loadRecordMarks(ctx, mk) {
    const r = monthRange(mk);
    if (!ctx.communityId || !ctx.uid) return Promise.resolve(new Set());
    return checkinsCol(ctx.communityId).where("workDate", ">=", r.start).where("workDate", "<=", r.end).get()
      .then((snap) => {
        const set = new Set();
        snap.forEach((d) => {
          const x = d.data() || {};
          if (String(x.uid) === String(ctx.uid)) set.add(String(x.workDate || ""));
        });
        return set;
      })
      .catch((err) => { console.warn("duty record marks failed", err); return new Set(); });
  }

  /* 該月份本人有日誌紀錄的日期集合 */
  function loadLogMarks(ctx, mk) {
    const r = monthRange(mk);
    if (!ctx.communityId || !ctx.uid) return Promise.resolve(new Set());
    return dutyLogsCol(ctx.communityId).where("workDate", ">=", r.start).where("workDate", "<=", r.end).get()
      .then((snap) => {
        const set = new Set();
        snap.forEach((d) => {
          const x = d.data() || {};
          if (String(x.uid) === String(ctx.uid)) set.add(String(x.workDate || ""));
        });
        return set;
      })
      .catch((err) => { console.warn("duty log marks failed", err); return new Set(); });
  }

  function watchRecordDay(ctx, st, rerender) {
    if (st.recUnsub) { try { st.recUnsub(); } catch {} st.recUnsub = null; }
    if (st.recPatrolUnsub) { try { st.recPatrolUnsub(); } catch {} st.recPatrolUnsub = null; }
    if (st.recLocUnsub) { try { st.recLocUnsub(); } catch {} st.recLocUnsub = null; }
    st.recordDay = null;
    st.recordPatrols = [];
    rerender();
    if (!ctx.communityId || !ctx.uid) return;
    const key = recDateKey(st);
    st.recUnsub = track(checkinsCol(ctx.communityId).doc(`${ctx.uid}_${key}`).onSnapshot((doc) => {
      st.recordDay = doc && doc.exists ? (doc.data() || {}) : null;
      rerender();
    }, (err) => { console.warn("duty record day listen failed", err); st.recordDay = null; rerender(); }));
    /* 社區當日的打卡點紀錄（清潔模組打卡） */
    st.recPatrolUnsub = track(cleanPatrolsCol(ctx.communityId).where("dateKey", "==", key).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => {
        const x = d.data() || {};
        list.push(Object.assign({ id: d.id }, x));
      });
      list.sort((a, b) => { const da = toDate(a.createdAt || a.updatedAt); const db = toDate(b.createdAt || b.updatedAt); return (da ? da.getTime() : 0) - (db ? db.getTime() : 0); });
      st.recordPatrols = list;
      rerender();
      /* 舊紀錄可能未存執行人姓名，以 uid 反查補齊後再重繪 */
      hydrateRecordUsers(list, ctx).then((changed) => { if (changed) rerender(); });
    }, (err) => { console.warn("duty record patrols listen failed", err); st.recordPatrols = []; rerender(); }));
    /* 打卡點的清潔重點設定：供舊紀錄（未存 allPoints）比對勾選狀態 */
    st.recLocUnsub = track(commRef(ctx.communityId).collection("clean_locations").onSnapshot((snap) => {
      const map = {};
      snap.forEach((d) => {
        const x = d.data() || {};
        map[String(d.id)] = Array.isArray(x.points) ? x.points : [];
      });
      st.cleanLocs = map;
      rerender();
    }, (err) => { console.warn("duty record locations listen failed", err); st.cleanLocs = {}; rerender(); }));
  }

  function subscribeRecordTab(root, ctx, st, rerender) {
    st.recDate = recDateKey(st);
    st.rerenderAll = rerender;
    st.reloadRecord = () => watchRecordDay(ctx, st, rerender);
    watchRecordDay(ctx, st, rerender);
    subscribeSchedule(ctx.communityId, ctx.uid, st, rerender);
  }

  /* 依目前畫面狀態算出本次打卡的出勤欄位（班別、遲到／早退／加班、工時、狀態） */
  function punchOutcome(ctx, type) {
    const ui = ctx && ctx.__punchUi;
    const st = (ui && ui.st) || {};
    const act = st.active || null;
    const duty = st.duty || DEFAULT_DUTY;
    const shift = String((act && act.shift) || "");
    const dateKey = (act && act.key) || todayKey();
    const next = Object.assign({}, (act && act.data) || st.checkin || {});
    if (type === "in") { next.inAt = new Date(); next.outAt = null; }
    else { next.outAt = new Date(); }
    const ev = evalAttendance(duty, ctx.category, shift, next, {
      dateKey, hasShift: !!shift, handovered: !!(st.todayHandover || st.__handoverDone),
    });
    return {
      shift,
      shiftStart: ev.win.start,
      shiftEnd: ev.win.end,
      status: ev.status,
      lateMin: ev.lateMin,
      earlyMin: ev.earlyMin,
      otMin: ev.otMin,
      workMin: ev.workMin,
    };
  }

  async function savePunch(ctx, type, photo, meta) {
    const ui = ctx && ctx.__punchUi;
    const act = (ui && ui.st && ui.st.active) || null;
    const tk = (act && act.key) || todayKey();
    const ref = checkinsCol(ctx.communityId).doc(`${ctx.uid}_${tk}`);
    const now = serverTs();
    const geo = {
      latitude: meta && meta.latitude != null ? meta.latitude : null,
      longitude: meta && meta.longitude != null ? meta.longitude : null,
      distance: meta && meta.distance != null ? meta.distance : null,
      accuracy: meta && meta.accuracy != null ? meta.accuracy : null,
    };
    const payload = {
      uid: ctx.uid, name: ctx.userName || "", category: ctx.category || "",
      workDate: tk, communityId: ctx.communityId, updatedAt: now,
    };
    if (type === "in") {
      Object.assign(payload, { inAt: now, outAt: null, inPhoto: photo || "", inGeo: geo });
    } else {
      Object.assign(payload, { outAt: now, outPhoto: photo || "", outGeo: geo });
    }
    Object.assign(payload, punchOutcome(ctx, type));
    await ref.set(payload, { merge: true });
  }

  function optimisticPunchRecord(base, ctx, type, photo, meta, workDate) {
    const now = new Date();
    const geo = {
      latitude: meta && meta.latitude != null ? meta.latitude : null,
      longitude: meta && meta.longitude != null ? meta.longitude : null,
      distance: meta && meta.distance != null ? meta.distance : null,
      accuracy: meta && meta.accuracy != null ? meta.accuracy : null,
    };
    const next = Object.assign({}, base || {}, {
      uid: ctx.uid,
      name: ctx.userName || "",
      category: ctx.category || "",
      workDate: workDate || todayKey(),
      communityId: ctx.communityId,
      updatedAt: now,
    });
    if (type === "in") {
      next.inAt = now;
      next.outAt = null;
      next.inPhoto = photo || "";
      next.inGeo = geo;
    } else {
      next.outAt = now;
      next.outPhoto = photo || "";
      next.outGeo = geo;
    }
    return next;
  }

  function applyOptimisticPunch(ctx, type, photo, meta) {
    const ui = ctx && ctx.__punchUi;
    if (!ui || !ui.st || typeof ui.rerender !== "function") return;
    const st = ui.st;
    const act = st.active || null;
    const key = (act && act.key) || todayKey();
    const next = optimisticPunchRecord((act && act.data) || st.checkin, ctx, type, photo, meta, key);
    if (key === todayKey()) st.checkin = next; else st.prevCheckin = next;
    const monthList = Array.isArray(st.monthCheckins) ? st.monthCheckins.slice() : [];
    const idx = monthList.findIndex((x) => x && String(x.workDate || "") === String(next.workDate || ""));
    if (idx >= 0) monthList[idx] = Object.assign({}, monthList[idx], next);
    else monthList.push(next);
    st.monthCheckins = monthList;
    ui.rerender();
  }

  function doPunch(ctx, type, btn) {
    if (!ctx || !ctx.communityId) { toast("缺少社區資訊", true); return; }
    if (!ctx.uid) { toast("尚未登入", true); return; }
    if (!window.NwPunchFlow) { toast("打卡模組載入失敗，請重新整理", true); return; }
    const isIn = type === "in";
    let lastPhoto = "";
    let lastMeta = null;
    /* 打卡時間窗檢查（依社區 settings/duty 設定；超出窗仍可打卡，但需確認） */
    const ui = ctx.__punchUi;
    const act = ui && ui.st && ui.st.active;
    if (act && act.shift) {
      const chk = punchWindowCheck(ui.st.duty || DEFAULT_DUTY, ctx.category, act.shift, type, act.key, new Date());
      if (!chk.ok) {
        const label = isIn ? "上班" : "下班";
        const msg = `目前不在允許的${label}打卡時間窗內（班別 ${chk.start}~${chk.end}）。\n仍要進行${label}打卡嗎？`;
        if (!window.confirm(msg)) return;
      }
    }
    if (btn) btn.disabled = true;
    window.NwPunchFlow.open({
      db,
      communityId: ctx.communityId,
      title: isIn ? "上班打卡" : "下班打卡",
      onConfirm: (photo, meta) => {
        lastPhoto = photo || "";
        lastMeta = meta || null;
        return savePunch(ctx, type, photo, meta);
      },
    }).then((r) => {
      if (btn) { try { btn.disabled = false; } catch {} }
      if (r && r.ok) {
        applyOptimisticPunch(ctx, type, lastPhoto, lastMeta);
        toast((isIn ? "上班" : "下班") + "打卡成功 " + fmtTime(new Date()));
      }
    }).catch((e) => {
      console.error(e);
      if (btn) { try { btn.disabled = false; } catch {} }
      toast("打卡失敗，請稍後再試", true);
    });
  }

  /* ==================================================================== */
  /* 班表                                                                  */
  /* ==================================================================== */
  /* 依班別名稱判斷標籤色系（一般班別／請假／例假） */
  function scheduleTag(duty, s) {
    const d = duty || DEFAULT_DUTY;
    const leaveTypes = Array.isArray(d.leaveTypes) && d.leaveTypes.length ? d.leaveTypes : DEFAULT_DUTY.leaveTypes;
    const holidayTypes = Array.isArray(d.holidayTypes) && d.holidayTypes.length ? d.holidayTypes : DEFAULT_DUTY.holidayTypes;
    const v = String(s || "");
    if (!v) return { kind: "", cls: "", style: "" };
    if (leaveTypes.map((x) => String(x)).includes(v) || v === "休假") {
      return { kind: "leave", cls: "", style: ' style="background:rgba(37,99,235,.10);color:#1d4ed8;"' };
    }
    if (holidayTypes.map((x) => String(x)).includes(v)) {
      return { kind: "holiday", cls: "", style: ' style="background:rgba(14,116,144,.12);color:#0e7490;"' };
    }
    return { kind: "shift", cls: "done", style: "" };
  }

  /* 目前檢視月份（預設當月） */
  function schedMonthOf(st) {
    const v = String((st && st.schedMonth) || "").trim();
    return /^\d{4}-\d{2}$/.test(v) ? v : monthKeyOf(new Date());
  }

  function shiftMonthKey(mk, delta) {
    const p = String(mk || "").split("-").map((x) => Number(x));
    const d = new Date(p[0], (p[1] || 1) - 1 + Number(delta || 0), 1);
    return monthKeyOf(isNaN(d.getTime()) ? new Date() : d);
  }

  /* 班表列表：同一列依序顯示 日期／排班狀況／打卡狀況（上班、下班）／申請按鈕 */
  function scheduleListHtml(mk, sched, duty, checkins) {
    const tk = todayKey();
    const rows = daysInMonth(mk).map((k) => {
      const s = (sched && sched[k]) || "";
      const tag = scheduleTag(duty, s);
      const isShift = tag.kind === "shift";
      const ck = (checkins && checkins[k]) || null;
      const hasIn = Boolean(isShift && ck && ck.inAt);
      const hasOut = Boolean(isShift && ck && ck.outAt);
      const needIn = isShift && k <= tk && !hasIn;
      const needOut = isShift && k <= tk && !hasOut;
      const rowStyle = k === tk ? ' style="border-color:var(--wc-red);"' : "";
      const punch = isShift
        ? `<div class="punch">
             <span class="pu${hasIn ? "" : " miss"}">上班 ${esc(hasIn ? fmtTime(ck.inAt) : "--:--")}</span>
             <span class="pu${hasOut ? "" : " miss"}">下班 ${esc(hasOut ? fmtTime(ck.outAt) : "--:--")}</span>
           </div>`
        : `<div class="punch"></div>`;
      return `
        <div class="wc-item sched-row"${rowStyle}>
          <div class="loc">${esc(fmtDateKey(k))}</div>
          <span class="wc-tag ${tag.cls}"${tag.style}>${esc(s || "未排班")}</span>
          ${punch}
          <button type="button" class="wc-apply" data-sched-apply="${esc(k)}" data-sched-shift="${esc(s)}"${needIn ? ' data-apply-in="1"' : ""}${needOut ? ' data-apply-out="1"' : ""}${isShift ? "" : " disabled"}>申請</button>
        </div>`;
    }).join("");
    return `<div class="wc-list">${rows}</div>`;
  }

  function scheduleCalendarHtml(mk, sched, duty) {
    const p = String(mk).split("-").map((x) => Number(x));
    const y = p[0], m = p[1];
    const startDow = new Date(y, m - 1, 1).getDay();
    const n = new Date(y, m, 0).getDate();
    const tk = todayKey();
    let cells = "";
    for (let i = 0; i < startDow; i++) cells += `<div class="wc-cal-cell empty"></div>`;
    for (let d = 1; d <= n; d++) {
      const k = `${y}-${pad2(m)}-${pad2(d)}`;
      const s = (sched && sched[k]) || "";
      const tag = scheduleTag(duty, s);
      const cls = ["wc-cal-cell", tag.kind, k === tk ? "today" : ""].filter(Boolean).join(" ");
      cells += `<div class="${cls}"><span class="d">${d}</span><span class="s">${esc(s || "—")}</span></div>`;
    }
    return `
      <div class="wc-cal-week">${["日", "一", "二", "三", "四", "五", "六"].map((w) => `<div>${w}</div>`).join("")}</div>
      <div class="wc-cal-grid">${cells}</div>`;
  }

  function scheduleCardHtml(st) {
    const cur = monthKeyOf(new Date());
    const mk = schedMonthOf(st);
    const view = (st && st.schedView) === "cal" ? "cal" : "list";
    const sched = (st && st.schedule) || {};
    const duty = (st && st.duty) || DEFAULT_DUTY;
    const body = view === "cal"
      ? scheduleCalendarHtml(mk, sched, duty)
      : scheduleListHtml(mk, sched, duty, (st && st.schedCheckins) || {});
    return `
      <section class="wc-card">
        <div class="hd"><div><h2>班表</h2></div></div>
        <div class="wc-datebar">
          <button type="button" class="wc-date-arrow" data-sched-nav="-1" aria-label="前一月">‹</button>
          <button type="button" class="wc-date-view" data-sched-month aria-label="選擇月份">${esc(mk)}</button>
          <button type="button" class="wc-date-arrow" data-sched-nav="1" aria-label="後一月"${mk >= cur ? " hidden" : ""}>›</button>
        </div>
        <div class="wc-mode-toggle" role="tablist" aria-label="檢視模式">
          <button type="button" class="wc-mode-btn" data-sched-view="list"${view === "list" ? ' aria-current="page"' : ""}>列表模式</button>
          <button type="button" class="wc-mode-btn" data-sched-view="cal"${view === "cal" ? ' aria-current="page"' : ""}>月曆模式</button>
        </div>
        ${body}
      </section>
    `;
  }

  /* 綁定班表卡片互動：前後月、月份選擇、列表／月曆切換 */
  function bindScheduleCard(root, st, ctx, hooks) {
    const cur = monthKeyOf(new Date());
    const mk = schedMonthOf(st);
    const modes = hooks || {};
    root.querySelectorAll("[data-sched-nav]").forEach((b) => {
      b.onclick = () => {
        const next = shiftMonthKey(mk, Number(b.getAttribute("data-sched-nav")) || 0);
        if (next > cur) return;
        if (typeof modes.onMonth === "function") modes.onMonth(next);
      };
    });
    const mb = root.querySelector("[data-sched-month]");
    if (mb) mb.onclick = () => openScheduleMonthPicker(ctx, st, mk, modes.onMonth);
    root.querySelectorAll("[data-sched-view]").forEach((b) => {
      b.onclick = () => {
        const v = b.getAttribute("data-sched-view") === "cal" ? "cal" : "list";
        if (v === ((st && st.schedView) === "cal" ? "cal" : "list")) return;
        if (typeof modes.onView === "function") modes.onView(v);
      };
    });
    root.querySelectorAll("[data-sched-apply]").forEach((b) => {
      if (b.disabled) { b.onclick = null; return; }
      b.onclick = () => openApplyModal(ctx, {
        dateKey: b.getAttribute("data-sched-apply"),
        duty: (st && st.duty) || DEFAULT_DUTY,
        sched: (st && st.schedule) || {},
        makeupIn: b.getAttribute("data-apply-in") === "1",
        makeupOut: b.getAttribute("data-apply-out") === "1",
      });
    });
  }

  /* ==================================================================== */
  /* 交接（保全早晚班）                                                     */
  /* ==================================================================== */
  function handoverFieldRow(k, v) {
    return `<div class="r"><span class="k">${esc(k)}</span><span class="v">${esc(v || "—")}</span></div>`;
  }
  function openHandoverView(hd) {
    const h = hd || {};
    const wrap = document.createElement("div");
    wrap.className = "wc-applywrap";
    wrap.innerHTML = `
      <div class="wc-applycard" role="dialog" aria-modal="true" aria-label="交接紀錄">
        <div class="wc-applyhd">
          <div class="t">交接紀錄　${esc(fmtDateKey(h.workDate || todayKey()))}</div>
          <button type="button" class="wc-applyclose" data-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-applybd">
          <section class="wc-card">
            <div class="wc-info">
              ${handoverFieldRow("交班人員", h.fromName || "")}
              ${handoverFieldRow("班別", h.shift || "")}
              ${handoverFieldRow("交接時間", h.at ? fmtTime(h.at) : "")}
              ${handoverFieldRow("鑰匙數量", h.keys)}
              ${handoverFieldRow("無線電數量", h.radio)}
              ${handoverFieldRow("巡邏進度", h.patrol)}
              ${handoverFieldRow("異常事件", h.issue)}
              ${handoverFieldRow("待辦事項", h.todo)}
              ${handoverFieldRow("備註", h.note)}
            </div>
            ${h.photo ? `<div class="wc-field"><label>交接照片</label><div class="wc-photo"><div class="wc-photo-box"><img src="${esc(h.photo)}" alt=""></div></div></div>` : ""}
          </section>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const cb = wrap.querySelector("[data-close]");
    if (cb) cb.onclick = close;
  }

  function openHandoverModal(ctx, st, onDone) {
    const s = st || {};
    let photo = "";
    const wrap = document.createElement("div");
    wrap.className = "wc-applywrap";
    wrap.innerHTML = `
      <div class="wc-applycard" role="dialog" aria-modal="true" aria-label="交班交接">
        <div class="wc-applyhd">
          <div class="t">交班交接　${esc(fmtDateKey(todayKey()))}</div>
          <button type="button" class="wc-applyclose" data-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-applybd">
          <section class="wc-card">
            <p class="wc-hint">交班前請完成交接內容，未交接將標記異常。</p>
            <div class="wc-field"><label>鑰匙數量</label><input type="number" min="0" id="hdKeys" placeholder="例：3"></div>
            <div class="wc-field"><label>無線電數量</label><input type="number" min="0" id="hdRadio" placeholder="例：2"></div>
            <div class="wc-field"><label>巡邏進度</label><input type="text" id="hdPatrol" placeholder="例：已完成 A、B 棟"></div>
            <div class="wc-field"><label>異常事件</label><textarea id="hdIssue" placeholder="有無異常狀況、處理情形"></textarea></div>
            <div class="wc-field"><label>待辦事項</label><textarea id="hdTodo" placeholder="交接給下一班的待辦"></textarea></div>
            <div class="wc-field"><label>備註</label><input type="text" id="hdNote" placeholder="其他說明"></div>
            <div class="wc-field"><label>交接照片</label>
              <div class="wc-photo">
                <div class="wc-photo-box" id="hdPhotoBox" style="display:none;">
                  <img id="hdPhotoImg" alt="" />
                  <button type="button" class="wc-photo-del" id="hdPhotoDel" aria-label="移除照片">×</button>
                </div>
                <div class="wc-photo-acts" id="hdPhotoActs">
                  <label class="wc-photo-btn">拍照<input type="file" accept="image/*" capture="environment" id="hdPhotoShot" hidden /></label>
                  <label class="wc-photo-btn">上傳照片<input type="file" accept="image/*" id="hdPhotoFile" hidden /></label>
                </div>
              </div>
            </div>
            <button class="wc-btn primary" type="button" id="hdSubmit">完成交接並交班</button>
          </section>
        </div>
      </div>`;
    document.body.appendChild(wrap);

    const q = (id) => wrap.querySelector(id);
    const box = q("#hdPhotoBox");
    const acts = q("#hdPhotoActs");
    const img = q("#hdPhotoImg");
    const applyPhoto = (url) => {
      photo = url || "";
      if (img) { if (url) img.src = url; else img.removeAttribute("src"); }
      if (box) box.style.display = url ? "block" : "none";
      if (acts) acts.style.display = url ? "none" : "flex";
    };
    wrap.querySelectorAll("#hdPhotoShot, #hdPhotoFile").forEach((i) => {
      i.onchange = () => { const f = i.files && i.files[0]; if (f) readImageFile(f, applyPhoto); };
    });
    const del = q("#hdPhotoDel");
    if (del) del.onclick = () => { applyPhoto(""); wrap.querySelectorAll("#hdPhotoShot, #hdPhotoFile").forEach((i) => { i.value = ""; }); };

    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const cb = wrap.querySelector("[data-close]");
    if (cb) cb.onclick = close;

    const submit = q("#hdSubmit");
    if (submit) submit.onclick = async () => {
      submit.disabled = true;
      const tk = (s.active && s.active.key) || todayKey();
      const payload = {
        fromUid: ctx.uid,
        fromName: ctx.userName || "",
        category: ctx.category || "",
        communityId: ctx.communityId,
        workDate: tk,
        shift: String(s.todayShift || ""),
        at: serverTs(),
        keys: Number(q("#hdKeys").value) || 0,
        radio: Number(q("#hdRadio").value) || 0,
        patrol: String(q("#hdPatrol").value || "").trim(),
        issue: String(q("#hdIssue").value || "").trim(),
        todo: String(q("#hdTodo").value || "").trim(),
        note: String(q("#hdNote").value || "").trim(),
        photo: photo || "",
      };
      try {
        await handoversCol(ctx.communityId).doc(`${ctx.uid}_${tk}`).set(payload, { merge: true });
        s.__handoverDone = true;
        s.todayHandover = payload;
        close();
        toast("交接完成");
        if (typeof onDone === "function") onDone();
      } catch (e) {
        console.error(e);
        submit.disabled = false;
        toast("交接儲存失敗，請稍後再試", true);
      }
    };
  }

  /* 申請彈窗（瀏覽器 90% 大小，以分頁按鈕切換 上班補卡／下班補卡／請假申請） */
  function openApplyModal(ctx, opts) {
    const o = opts || {};
    const c = ctx || {};
    const duty = o.duty || DEFAULT_DUTY;
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(o.dateKey)) ? String(o.dateKey) : todayKey();
    const leaveTypes = Array.isArray(duty.leaveTypes) && duty.leaveTypes.length ? duty.leaveTypes : DEFAULT_DUTY.leaveTypes;
    const draftSt = { draft: {} };
    const tabs = [];
    if (o.makeupIn) tabs.push(["makeup-in", "上班補卡"]);
    if (o.makeupOut) tabs.push(["makeup-out", "下班補卡"]);
    tabs.push(["leave", "請假申請"]);
    let cur = tabs[0][0];
    const activeStyle = "border-color:var(--wc-red);color:var(--wc-red-dark);font-weight:900;background:rgba(211,47,47,.06);";
    const punchOf = (k) => (k === "makeup-out" ? "out" : "in");
    /* 依日期取當日排班班別，回傳該班別的上下班時間（自動帶入請假時間） */
    const schedMap = (o.sched && typeof o.sched === "object") ? o.sched : {};
    const shiftTimeOf = (dk) => {
      const nm = String(schedMap[dk] || "").trim();
      if (!nm) return "";
      const w = shiftWindow(duty, c.category, nm);
      return w.start ? `${w.start} ~ ${w.end}` : "";
    };

    const makeupForm = (k) => {
      const d = draftSt.draft || {};
      const punch = punchOf(k);
      const makeDate = d.wdMakeupDate || dateKey;
      const makeTime = d.wdMakeupTime || (punch === "out" ? duty.workEnd : duty.workStart) || "08:00";
      const makeReason = d.wdMakeupReason || "";
      return `
        <section class="wc-card">
          <div class="wc-field"><label>日期</label><input type="date" id="wdMakeupDate" value="${esc(makeDate)}"></div>
          <div class="wc-field"><label>補卡別</label><div class="wc-applytype">${punch === "out" ? "下班補卡" : "上班補卡"}</div></div>
          <div class="wc-field"><label>時間</label><input type="time" id="wdMakeupTime" value="${esc(makeTime)}"></div>
          <div class="wc-field"><label>事由</label><textarea id="wdMakeupReason" placeholder="請輸入補卡事由">${esc(makeReason)}</textarea></div>
          <button class="wc-btn primary" type="button" id="wdMakeupSubmit">送出補卡</button>
        </section>`;
    };

    const leaveForm = () => {
      const d = draftSt.draft || {};
      const leaveDate = d.wdLeaveDate || dateKey;
      const leaveType = d.wdLeaveType || leaveTypes[0] || "";
      const leaveTime = typeof d.wdLeaveTime === "string" ? d.wdLeaveTime : shiftTimeOf(leaveDate);
      const leavePhoto = typeof d.wdLeavePhoto === "string" ? d.wdLeavePhoto : "";
      const leaveReason = d.wdLeaveReason || "";
      return `
        <section class="wc-card">
          <div class="wc-field"><label>日期</label><input type="date" id="wdLeaveDate" value="${esc(leaveDate)}"></div>
          <div class="wc-field"><label>時間</label><input type="text" id="wdLeaveTime" value="${esc(leaveTime)}" placeholder="例：08:00 ~ 17:00"></div>
          <div class="wc-field"><label>假別</label><select id="wdLeaveType">${leaveTypes.map((t) => `<option value="${esc(t)}"${t === leaveType ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
          <div class="wc-field"><label>事由</label><textarea id="wdLeaveReason" placeholder="請輸入請假事由">${esc(leaveReason)}</textarea></div>
          <div class="wc-field"><label>照片</label>
            <div class="wc-photo">
              <div class="wc-photo-box" id="wdLeavePhotoBox" style="display:${leavePhoto ? "block" : "none"};">
                <img id="wdLeavePhotoImg"${leavePhoto ? ` src="${esc(leavePhoto)}"` : ""} alt="" />
                <button type="button" class="wc-photo-del" id="wdLeavePhotoDel" aria-label="移除照片">×</button>
              </div>
              <div class="wc-photo-acts" id="wdLeavePhotoActs" style="display:${leavePhoto ? "none" : "flex"};">
                <label class="wc-photo-btn">拍照<input type="file" accept="image/*" capture="environment" id="wdLeaveShot" hidden /></label>
                <label class="wc-photo-btn">上傳照片<input type="file" accept="image/*" id="wdLeaveFile" hidden /></label>
              </div>
            </div>
          </div>
          <button class="wc-btn primary" type="button" id="wdLeaveSubmit">送出請假</button>
        </section>`;
    };

    const wrap = document.createElement("div");
    wrap.className = "wc-applywrap";
    wrap.innerHTML = `
      <div class="wc-applycard" role="dialog" aria-modal="true" aria-label="申請">
        <div class="wc-applyhd">
          <div class="t">申請　${esc(fmtDateKey(dateKey))}</div>
          <button type="button" class="wc-applyclose" data-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-applytabs" role="tablist" aria-label="申請類別"></div>
        <div class="wc-applybd"></div>
      </div>`;
    document.body.appendChild(wrap);

    const tabsEl = wrap.querySelector(".wc-applytabs");
    const bdEl = wrap.querySelector(".wc-applybd");

    const paint = () => {
      if (cur !== "leave") draftSt.draft.wdMakeupType = punchOf(cur);
      tabsEl.innerHTML = tabs.map(([k, label]) => `<button type="button" class="wc-btn-sm" role="tab" data-apply-tab="${k}"${k === cur ? ' aria-current="page"' : ""} style="${k === cur ? activeStyle : ""}">${label}</button>`).join("");
      bdEl.innerHTML = cur === "leave" ? leaveForm() : makeupForm(cur);
      tabsEl.querySelectorAll("[data-apply-tab]").forEach((b) => {
        b.onclick = () => {
          const k = b.getAttribute("data-apply-tab");
          if (k === cur) return;
          readForm(bdEl, draftSt);
          cur = k;
          paint();
        };
      });
      const ls = bdEl.querySelector("#wdLeaveSubmit");
      if (ls) ls.onclick = () => submitLeave(c, draftSt, bdEl, ls);
      const ms = bdEl.querySelector("#wdMakeupSubmit");
      if (ms) ms.onclick = () => submitMakeup(c, draftSt, bdEl, ms);
      /* 改日期時，時間自動帶入該日排班班別的上下班時間 */
      const ld = bdEl.querySelector("#wdLeaveDate");
      const lt = bdEl.querySelector("#wdLeaveTime");
      if (ld && lt) ld.onchange = () => {
        const t = shiftTimeOf(String(ld.value || ""));
        lt.value = t;
        draftSt.draft.wdLeaveTime = t;
      };
      /* 照片：拍照或上傳，僅保留一張 */
      const box = bdEl.querySelector("#wdLeavePhotoBox");
      const acts = bdEl.querySelector("#wdLeavePhotoActs");
      const img = bdEl.querySelector("#wdLeavePhotoImg");
      const del = bdEl.querySelector("#wdLeavePhotoDel");
      const applyPhoto = (url) => {
        draftSt.draft.wdLeavePhoto = url || "";
        if (img) { if (url) img.src = url; else img.removeAttribute("src"); }
        if (box) box.style.display = url ? "block" : "none";
        if (acts) acts.style.display = url ? "none" : "flex";
        if (del) del.onclick = () => applyPhoto("");
        bdEl.querySelectorAll("#wdLeaveShot, #wdLeaveFile").forEach((i) => { i.value = ""; });
      };
      bdEl.querySelectorAll("#wdLeaveShot, #wdLeaveFile").forEach((input) => {
        input.onchange = () => {
          const f = input.files && input.files[0];
          if (f) readImageFile(f, applyPhoto);
        };
      });
      if (box) applyPhoto(String(draftSt.draft.wdLeavePhoto || ""));
    };
    paint();

    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const cb = wrap.querySelector("[data-close]");
    if (cb) cb.onclick = close;
  }

  /* 僅列出（且不快於當月）後台已編排班表的月份 */
  function loadScheduleMonths(cid) {
    if (!cid) return Promise.resolve([]);
    return schedulesCol(cid).where("month", "<=", monthKeyOf(new Date())).get()
      .then((snap) => {
        const set = new Set();
        snap.forEach((d) => {
          const m = String((d.data() || {}).month || "").trim();
          if (/^\d{4}-\d{2}$/.test(m)) set.add(m);
        });
        return Array.from(set).sort((a, b) => b.localeCompare(a));
      })
      .catch((err) => { console.warn("schedule months load failed", err); return []; });
  }

  function openScheduleMonthPicker(ctx, st, current, onPick) {
    const cur = monthKeyOf(new Date());
    const wrap = document.createElement("div");
    wrap.className = "wc-datewrap";
    wrap.innerHTML = `<div class="wc-datecard"><div class="wc-dateloading">載入中…</div></div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const card = wrap.querySelector(".wc-datecard");
    const paint = (months) => {
      const list = (months || []).slice();
      list.push(cur);
      list.push(current);
      const uniq = Array.from(new Set(list)).filter((m) => /^\d{4}-\d{2}$/.test(m) && m <= cur).sort((a, b) => b.localeCompare(a));
      const btns = uniq.length
        ? uniq.map((m) => `<button type="button" class="wc-monthbtn" data-month="${esc(m)}"${m === current ? ' aria-current="page"' : ""}>${esc(m)}</button>`).join("")
        : `<div class="wc-dateloading">目前沒有班表資料</div>`;
      card.innerHTML = `
        <div class="wc-datehead">
          <div class="wc-dateym">選擇月份</div>
          <button type="button" class="wc-date-arrow" data-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-monthgrid">${btns}</div>
      `;
      card.querySelectorAll("[data-month]").forEach((b) => {
        b.onclick = () => { close(); if (typeof onPick === "function") onPick(b.getAttribute("data-month")); };
      });
      const cb = card.querySelector("[data-close]");
      if (cb) cb.onclick = close;
    };
    loadScheduleMonths(ctx && ctx.communityId).then((months) => { if (wrap.parentNode) paint(months); });
  }

  /* 監聽指定月份本人的打卡紀錄，用於班表顯示打卡狀況 */
  function watchScheduleCheckins(cid, uid, st, rerender) {
    if (st.schedCkUnsub) { try { st.schedCkUnsub(); } catch {} st.schedCkUnsub = null; }
    st.schedCheckins = {};
    if (!cid || !uid) return;
    const r = monthRange(st.schedMonth);
    st.schedCkUnsub = track(checkinsCol(cid).where("workDate", ">=", r.start).where("workDate", "<=", r.end).onSnapshot((snap) => {
      const map = {};
      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.uid) !== String(uid)) return;
        map[String(x.workDate || "")] = { inAt: x.inAt || null, outAt: x.outAt || null };
      });
      st.schedCheckins = map;
      if (typeof rerender === "function") rerender();
    }, (err) => { console.warn("duty schedule checkins listen failed", err); st.schedCheckins = {}; if (typeof rerender === "function") rerender(); }));
  }

  /* 監聽指定月份的本人的班別 */
  function watchScheduleMonth(cid, uid, st, rerender) {
    if (st.schedUnsub) { try { st.schedUnsub(); } catch {} st.schedUnsub = null; }
    st.schedule = {};
    st.schedMonth = schedMonthOf(st);
    if (!cid) { if (typeof rerender === "function") rerender(); return; }
    const mk = st.schedMonth;
    st.schedUnsub = schedulesCol(cid).where("month", "==", mk).onSnapshot((snap) => {
      const map = {};
      snap.forEach((d) => {
        const x = d.data() || {};
        const shifts = x.shifts || {};
        const s = shifts[uid];
        if (s) map[String(x.dateKey || d.id)] = String(s);
      });
      st.schedule = map;
      if (typeof rerender === "function") rerender();
    }, (err) => { console.warn("duty schedule month listen failed", err); st.schedule = {}; if (typeof rerender === "function") rerender(); });
    watchScheduleCheckins(cid, uid, st, rerender);
  }

  function subscribeSchedule(cid, uid, st, rerender) {
    st.schedMonth = monthKeyOf(new Date());
    st.schedView = st.schedView === "cal" ? "cal" : "list";
    subscribeDutySettings(cid, (d) => { st.duty = mergedDuty(d); rerender(); });
    watchScheduleMonth(cid, uid, st, rerender);
  }

  /* ==================================================================== */
  /* 請假／補卡                                                            */
  /* ==================================================================== */
  /* 將選取的圖片壓縮成 JPEG data URL（長邊上限 720px） */
  function readImageFile(file, cb) {
    if (!file) return;
    if (!/^image\//.test(String(file.type || ""))) { toast("請選擇圖片檔", true); return; }
    const rd = new FileReader();
    rd.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        const g = cv.getContext("2d");
        g.drawImage(img, 0, 0, w, h);
        let url = "";
        try { url = cv.toDataURL("image/jpeg", 0.65); } catch { url = String(rd.result || ""); }
        cb(url);
      };
      img.onerror = () => cb("");
      img.src = String(rd.result || "");
    };
    rd.onerror = () => cb("");
    rd.readAsDataURL(file);
  }

  function readForm(root, st) {
    st.draft = st.draft || {};
    const ids = ["wdLeaveDate", "wdLeaveTime", "wdLeaveType", "wdLeaveReason", "wdMakeupDate", "wdMakeupType", "wdMakeupTime", "wdMakeupReason"];
    ids.forEach((id) => {
      const e = root.querySelector("#" + id);
      if (e && typeof e.value === "string") st.draft[id] = e.value;
    });
  }

  function recordItem(r) {
    const isLeave = String(r.type) === "leave";
    const label = isLeave ? "請假" : "補卡";
    const detail = isLeave
      ? `${esc(r.leaveType || "")}${r.reason ? "　" + esc(r.reason) : ""}`
      : `${String(r.punchType) === "out" ? "下班" : "上班"}補卡　${esc(r.timeHM || "")}${r.reason ? "　" + esc(r.reason) : ""}`;
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(fmtDateKey(r.dateKey || ""))}</div>
          <span class="wc-tag ${isLeave ? "" : "done"}">${label}</span>
        </div>
        <div class="note">${detail || "—"}</div>
        <div class="time">${esc(fmtDateTime(r.createdAt))}</div>
      </div>`;
  }

  function renderLeaveTab(root, ctx, st) {
    readForm(root, st);
    st.mode = st.mode || "leave";
    const duty = st.duty || DEFAULT_DUTY;
    const leaveTypes = Array.isArray(duty.leaveTypes) && duty.leaveTypes.length ? duty.leaveTypes : DEFAULT_DUTY.leaveTypes;
    const mode = st.mode;
    const records = st.records || [];
    const draft = st.draft || {};

    const leaveDate = draft.wdLeaveDate || todayKey();
    const leaveType = draft.wdLeaveType || leaveTypes[0] || "";
    const leaveReason = draft.wdLeaveReason || "";
    const makeDate = draft.wdMakeupDate || todayKey();
    const makeType = draft.wdMakeupType === "out" ? "out" : "in";
    const makeTime = draft.wdMakeupTime || duty.workStart || "08:00";
    const makeReason = draft.wdMakeupReason || "";

    const toggleBtn = (k, label) => `
      <button class="wc-btn-sm" type="button" data-wd-mode="${k}" style="${mode === k ? "border-color:var(--wc-red);color:var(--wc-red-dark);font-weight:900;background:rgba(211,47,47,.06);" : ""}">${label}</button>`;

    const leaveForm = `
      <div class="wc-field"><label>日期</label><input type="date" id="wdLeaveDate" value="${esc(leaveDate)}"></div>
      <div class="wc-field"><label>假別</label><select id="wdLeaveType">${leaveTypes.map((t) => `<option value="${esc(t)}"${t === leaveType ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
      <div class="wc-field"><label>事由</label><textarea id="wdLeaveReason" placeholder="請輸入請假事由">${esc(leaveReason)}</textarea></div>
      <button class="wc-btn primary" type="button" id="wdLeaveSubmit">送出請假</button>
    `;

    const makeupForm = `
      <div class="wc-field"><label>日期</label><input type="date" id="wdMakeupDate" value="${esc(makeDate)}"></div>
      <div class="wc-field"><label>補卡別</label><select id="wdMakeupType">
        <option value="in"${makeType === "in" ? " selected" : ""}>上班</option>
        <option value="out"${makeType === "out" ? " selected" : ""}>下班</option>
      </select></div>
      <div class="wc-field"><label>時間</label><input type="time" id="wdMakeupTime" value="${esc(makeTime)}"></div>
      <div class="wc-field"><label>事由</label><textarea id="wdMakeupReason" placeholder="請輸入補卡事由">${esc(makeReason)}</textarea></div>
      <button class="wc-btn primary" type="button" id="wdMakeupSubmit">送出補卡</button>
    `;

    root.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div><h2>請假／補卡</h2><p>送出後立即生效</p></div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:14px;">
          ${toggleBtn("leave", "請假")}${toggleBtn("makeup", "補卡")}
        </div>
        ${mode === "leave" ? leaveForm : makeupForm}
      </section>

      <section class="wc-card">
        <div class="hd">
          <div><h2>我的紀錄</h2><p>${esc(monthKeyOf(new Date()))}</p></div>
        </div>
        ${records.length ? `<div class="wc-list">${records.map(recordItem).join("")}</div>` : `<div class="wc-empty">本月尚無紀錄</div>`}
      </section>
    `;

    root.querySelectorAll("[data-wd-mode]").forEach((b) => {
      b.onclick = () => { readForm(root, st); st.mode = b.getAttribute("data-wd-mode"); renderLeaveTab(root, ctx, st); };
    });
    const ls = root.querySelector("#wdLeaveSubmit");
    if (ls) ls.onclick = () => submitLeave(ctx, st, root, ls);
    const ms = root.querySelector("#wdMakeupSubmit");
    if (ms) ms.onclick = () => submitMakeup(ctx, st, root, ms);
  }

  function subscribeLeaveTab(root, ctx, st, rerender) {
    subscribeDutySettings(ctx.communityId, (d) => { st.duty = mergedDuty(d); rerender(); });
    if (!ctx.communityId) { st.records = []; return; }
    const r = monthRange(monthKeyOf(new Date()));
    track(requestsCol(ctx.communityId).where("dateKey", ">=", r.start).where("dateKey", "<=", r.end).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.uid) === String(ctx.uid)) list.push(x);
      });
      list.sort((a, b) => msOf(b.createdAt) - msOf(a.createdAt));
      st.records = list;
      rerender();
    }, (err) => { console.warn("duty requests listen failed", err); st.records = []; rerender(); }));
  }

  async function submitLeave(ctx, st, root, btn) {
    readForm(root, st);
    const draft = st.draft || {};
    const dateKey = String(draft.wdLeaveDate || "").trim() || todayKey();
    const leaveType = String(draft.wdLeaveType || "").trim();
    const timeRange = String(draft.wdLeaveTime || "").trim();
    const photo = String(draft.wdLeavePhoto || "");
    const reason = String(draft.wdLeaveReason || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) { toast("請選擇請假日期", true); return; }
    if (!leaveType) { toast("請選擇假別", true); return; }
    if (!ctx.communityId || !ctx.uid) { toast("缺少社區或登入資訊", true); return; }
    if (btn) { btn.disabled = true; btn.textContent = "送出中…"; }
    try {
      const payload = {
        type: "leave",
        uid: ctx.uid,
        name: ctx.userName || "",
        category: ctx.category || "",
        dateKey,
        leaveType,
        timeRange,
        reason,
        createdAt: serverTs(),
        createdBy: ctx.uid,
        communityId: ctx.communityId,
      };
      if (photo) payload.photo = photo;
      await requestsCol(ctx.communityId).add(payload);
      const ta = root.querySelector("#wdLeaveReason");
      if (ta) ta.value = "";
      draft.wdLeaveReason = "";
      toast("請假已送出");
    } catch (e) {
      console.error(e);
      toast("送出失敗，請稍後再試", true);
      if (btn) { btn.disabled = false; btn.textContent = "送出請假"; }
    }
  }

  async function submitMakeup(ctx, st, root, btn) {
    readForm(root, st);
    const draft = st.draft || {};
    const dateKey = String(draft.wdMakeupDate || "").trim() || todayKey();
    const punchType = String(draft.wdMakeupType) === "out" ? "out" : "in";
    const timeHM = String(draft.wdMakeupTime || "").trim();
    const reason = String(draft.wdMakeupReason || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) { toast("請選擇補卡日期", true); return; }
    if (!/^\d{2}:\d{2}$/.test(timeHM)) { toast("請選擇補卡時間", true); return; }
    if (!ctx.communityId || !ctx.uid) { toast("缺少社區或登入資訊", true); return; }
    const part = dateKey.split("-").map((x) => Number(x));
    const hm = timeHM.split(":").map((x) => Number(x));
    const when = new Date(part[0], part[1] - 1, part[2], hm[0], hm[1], 0, 0);
    const field = punchType === "out" ? "outAt" : "inAt";
    if (btn) { btn.disabled = true; btn.textContent = "送出中…"; }
    try {
      await requestsCol(ctx.communityId).add({
        type: "makeup",
        uid: ctx.uid,
        name: ctx.userName || "",
        category: ctx.category || "",
        dateKey,
        punchType,
        timeHM,
        reason,
        createdAt: serverTs(),
        createdBy: ctx.uid,
        communityId: ctx.communityId,
      });
      const payload = {
        uid: ctx.uid,
        name: ctx.userName || "",
        category: ctx.category || "",
        workDate: dateKey,
        communityId: ctx.communityId,
        updatedAt: serverTs(),
      };
      payload[field] = when;
      await checkinsCol(ctx.communityId).doc(`${ctx.uid}_${dateKey}`).set(payload, { merge: true });
      const ta = root.querySelector("#wdMakeupReason");
      if (ta) ta.value = "";
      draft.wdMakeupReason = "";
      toast("補卡已送出");
    } catch (e) {
      console.error(e);
      toast("送出失敗，請稍後再試", true);
      if (btn) { btn.disabled = false; btn.textContent = "送出補卡"; }
    }
  }

  /* ==================================================================== */
  /* 勤務（與社區前台勤務模組共用資料，呈現同步）                            */
  /* ==================================================================== */
  const DUTY_CATEGORY_ORDER = ["總幹事", "秘書", "清潔", "機電", "保全"];

  function startOfWeekKey(key) {
    const p = String(key || "").split("-").map((x) => Number(x));
    const d = (p.length === 3 && p.every((n) => Number.isFinite(n))) ? new Date(p[0], p[1] - 1, p[2]) : new Date();
    d.setDate(d.getDate() - d.getDay());
    return dateKeyOf(d);
  }
  function weekDaysKeys(weekStartKey) {
    const base = startOfWeekKey(weekStartKey);
    return Array.from({ length: 7 }, (_, i) => shiftDateKey(base, i));
  }
  function weekLabelOf(weekStartKey) {
    const ws = startOfWeekKey(weekStartKey);
    const end = shiftDateKey(ws, 6);
    const a = String(ws).slice(5).replace(/-/g, "/");
    const b = String(end).slice(5).replace(/-/g, "/");
    return `${a}（${weekdayZh(ws)}）～ ${b}（${weekdayZh(end)}）`;
  }
  function clearSubs(arr) { (arr || []).forEach((u) => { try { u(); } catch {} }); if (arr) arr.length = 0; }

  function isDutyStaffUser(v) {
    const cat = String((v && v.category) || "").trim();
    const role = String((v && v.role) || "").trim();
    if (role === "住戶" || role === "resident" || role === "停用") return false;
    return DUTY_CATEGORY_ORDER.includes(cat);
  }
  function pickDutyStaff(d) {
    const v = d.data() || {};
    const name = String(v.displayName || v.name || v.fullName || v.username || v.email || "").trim() || "未命名";
    return {
      id: d.id,
      name,
      category: String(v.category || "").trim(),
      title: String(v.title || v.subCategory || "").trim(),
      email: String(v.email || v.username || "").trim(),
      phone: String(v.phone || v.phoneNormalized || "").trim(),
      avatarUrl: String(v.avatarDataUrl || v.avatar || "").trim(),
      avatarText: name.slice(0, 1).toUpperCase(),
    };
  }
  function finishDutyStaff(list, st, rerender) {
    list.sort((a, b) => (DUTY_CATEGORY_ORDER.indexOf(a.category) - DUTY_CATEGORY_ORDER.indexOf(b.category))
      || String(a.name).localeCompare(String(b.name), "zh-Hant-TW"));
    st.dutyStaff = list;
    st.dutyStaffLoaded = true;
    if (typeof rerender === "function") rerender();
  }
  function loadDutyStaff(cid, st, rerender) {
    if (!cid) { finishDutyStaff([], st, rerender); return; }
    db.collection("users").where("communityIds", "array-contains", String(cid)).get()
      .then((snap) => {
        const list = [];
        snap.forEach((d) => { if (isDutyStaffUser(d.data() || {})) list.push(pickDutyStaff(d)); });
        if (list.length) { finishDutyStaff(list, st, rerender); return; }
        db.collection("users").where("role", "==", "工作").get()
          .then((s2) => {
            const alt = [];
            s2.forEach((d) => { if (isDutyStaffUser(d.data() || {})) alt.push(pickDutyStaff(d)); });
            finishDutyStaff(alt, st, rerender);
          })
          .catch(() => finishDutyStaff([], st, rerender));
      })
      .catch((e) => { console.warn("load duty staff failed", e); finishDutyStaff([], st, rerender); });
  }

  function dutyGroups(staff) {
    return DUTY_CATEGORY_ORDER
      .map((cat) => ({ cat, list: (staff || []).filter((s) => s.category === cat) }))
      .filter((g) => g.list.length);
  }
  function dutyAvatarHtml(s, cls) {
    if (s.avatarUrl) return `<div class="${cls}"><img src="${esc(s.avatarUrl)}" alt="${esc(s.name)}" /></div>`;
    return `<div class="${cls}"><span>${esc(s.avatarText || String(s.name || "人").slice(0, 1))}</span></div>`;
  }

  /* ---- 班表 ---- */
  function setupDutySchedule(ctx, st, rerender) {
    const cid = ctx.communityId;
    st.dutyWeekStart = startOfWeekKey(st.dutyWeekStart || todayKey());
    const months = Array.from(new Set(weekDaysKeys(st.dutyWeekStart).map((k) => k.slice(0, 7))));
    st.dutySchedMap = {};
    clearSubs(st.dutySchedSubs);
    if (!cid) return;
    months.forEach((mk) => {
      const u = schedulesCol(cid).where("month", "==", mk).onSnapshot((snap) => {
        Object.keys(st.dutySchedMap).forEach((k) => { if (k.slice(0, 7) === mk) delete st.dutySchedMap[k]; });
        snap.forEach((d) => { const x = d.data() || {}; st.dutySchedMap[String(x.dateKey || d.id)] = x.shifts || {}; });
        if (typeof rerender === "function") rerender();
      }, (err) => { console.warn("duty schedule listen failed", err); });
      st.dutySchedSubs.push(u);
    });
  }
  function resubDutySchedule(ctx, st) {
    setupDutySchedule(ctx, st, st.dutyRerender);
    if (typeof st.dutyRerender === "function") st.dutyRerender();
  }
  /* 設定單日班別（與社區前台共用 duty_schedules） */
  async function setDutyShift(ctx, dateKey, uid, value) {
    const cid = ctx && ctx.communityId;
    if (!cid || !dateKey || !uid) return;
    const month = String(dateKey).slice(0, 7);
    const shifts = {};
    if (value) shifts[uid] = value;
    else {
      const del = firebase.firestore.FieldValue.delete ? firebase.firestore.FieldValue.delete() : undefined;
      if (del === undefined) { toast("此環境不支援刪除欄位", true); return; }
      shifts[uid] = del;
    }
    try {
      await schedulesCol(cid).doc(String(dateKey)).set({
        dateKey,
        month,
        shifts,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedBy: String((ctx && ctx.userName) || ""),
      }, { merge: true });
      toast(value ? `已設定：${value}` : "已清除班別");
    } catch (e) {
      console.warn("set duty shift failed", e);
      toast("儲存班別失敗", true);
    }
  }
  function ensureDutyShiftPicker() {
    let modal = document.getElementById("wdDutyShiftModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "wdDutyShiftModal";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-backdrop" data-wd-shift-close="1"></div>
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="wdDutyShiftTitle">
        <div class="modal-hd">
          <h3 class="modal-title" id="wdDutyShiftTitle">設定班別</h3>
          <button class="modal-close" type="button" data-wd-shift-close="1" aria-label="關閉">×</button>
        </div>
        <div class="modal-body" id="wdDutyShiftBody"></div>
        <div class="modal-ft"><button class="btn" type="button" data-wd-shift-close="1">取消</button></div>
      </div>`;
    document.body.appendChild(modal);
    return modal;
  }
  function openDutyShiftPicker(ctx, st, dk, uid) {
    const dateKey = String(dk || "").trim();
    const staffId = String(uid || "").trim();
    if (!dateKey || !staffId) return;
    const settings = st.dutySettings || mergedDuty(null);
    const person = (st.dutyStaff || []).find((x) => String(x.id) === staffId);
    const cur = String(((st.dutySchedMap || {})[dateKey] || {})[staffId] || "").trim();
    const roleNames = (((settings.roleShifts || {})[person && person.category]) || []).map((x) => x && x.name).filter(Boolean);
    const workList = roleNames.length ? roleNames.slice() : (settings.shifts || []).slice();
    const leaveList = (settings.leaveTypes || []).slice();
    const holidayList = (settings.holidayTypes || []).slice();
    if (cur && workList.indexOf(cur) < 0 && leaveList.indexOf(cur) < 0 && holidayList.indexOf(cur) < 0) workList.unshift(cur);

    const modal = ensureDutyShiftPicker();
    const body = modal.querySelector("#wdDutyShiftBody");
    const title = modal.querySelector("#wdDutyShiftTitle");
    const close = () => { modal.hidden = true; document.body.style.overflow = ""; };
    if (title) title.textContent = `設定班別｜${(person && person.name) || "人員"}`;
    const optBtn = (o, key) => {
      const sel = o === cur;
      return `<button type="button" class="wc-btn-sm${key === "leave" ? " danger" : ""}" data-wd-shift-opt="${esc(o)}" style="margin-top:0;${sel ? "background:linear-gradient(135deg,var(--wc-red),var(--wc-red-dark));border-color:transparent;color:#fff;" : ""}">${esc(o)}</button>`;
    };
    const groupHtml = (label, list, key) => list.length
      ? `<div><div style="font-size:12px;font-weight:900;color:var(--wc-muted);margin-bottom:6px;">${esc(label)}</div><div style="display:flex;flex-wrap:wrap;gap:8px;">${list.map((o) => optBtn(o, key)).join("")}</div></div>`
      : "";
    body.innerHTML = `
      <div style="font-size:13px;font-weight:800;color:var(--wc-muted);margin-bottom:10px;">${esc(dateKey.slice(5).replace("-", "/"))}（週${esc(weekdayZh(dateKey))}）</div>
      <div style="display:grid;gap:14px;">
        ${groupHtml("班別", workList, "work")}
        ${groupHtml("假日", holidayList, "holiday")}
        ${groupHtml("請假", leaveList, "leave")}
        <div><button type="button" class="wc-btn-sm" data-wd-shift-opt="" style="margin-top:0;width:100%;text-align:center;">清除（未排）</button></div>
      </div>`;
    modal.querySelectorAll("[data-wd-shift-close]").forEach((b) => { b.onclick = close; });
    body.querySelectorAll("[data-wd-shift-opt]").forEach((b) => {
      b.onclick = () => {
        const val = b.getAttribute("data-wd-shift-opt") || "";
        close();
        setDutyShift(ctx, dateKey, staffId, val);
      };
    });
    modal.hidden = false;
    document.body.style.overflow = "hidden";
  }
  function renderDutySchedulePane(pane, ctx, st) {
    if (!st.dutyStaffLoaded) { pane.innerHTML = `<section class="wc-card"><div class="wc-empty">載入中…</div></section>`; return; }
    const staff = st.dutyStaff || [];
    const settings = st.dutySettings || mergedDuty(null);
    const leaveSet = new Set((settings.leaveTypes || []).map((x) => String(x)));
    const holSet = new Set((settings.holidayTypes || []).map((x) => String(x)));
    const days = weekDaysKeys(st.dutyWeekStart || todayKey());
    const map = st.dutySchedMap || {};
    const today = todayKey();
    const head = days.map((dk) => {
      const isToday = dk === today;
      return `<th${isToday ? ' class="today"' : ""}><span class="nm">${esc(dk.slice(5).replace("-", "/"))}</span><span class="sub">週${esc(weekdayZh(dk))}</span></th>`;
    }).join("");
    const rows = staff.map((s) => {
      const cells = days.map((dk) => {
        const name = String((map[dk] || {})[s.id] || "").trim();
        let cls = "cell";
        if (name) cls += leaveSet.has(name) ? " leave" : (holSet.has(name) ? " holiday" : " on");
        return `<td><button type="button" class="${cls}" data-wd-shiftcell="${esc(dk)}" data-wd-shiftuid="${esc(String(s.id))}" style="cursor:pointer;font-family:inherit;">${esc(name || "—")}</button></td>`;
      }).join("");
      return `<tr><th><span class="nm">${esc(s.name)}</span><span class="sub">${esc(s.category)}</span></th>${cells}</tr>`;
    }).join("");
    pane.innerHTML = `
      <section class="wc-card">
        <div class="hd"><div><h2>班表</h2><p>與社區前台勤務班表同步</p></div><div class="wc-recops"><button class="wc-btn-sm" type="button" id="wdDutySchedulePdfBtn">匯出PDF</button></div></div>
        <div class="wc-datebar" style="margin-bottom:12px;">
          <button class="wc-date-arrow" type="button" id="wdDutyPrevWeek" aria-label="上一週">‹</button>
          <div class="wc-weeklabel">${esc(weekLabelOf(st.dutyWeekStart))}</div>
          <button class="wc-date-arrow" type="button" id="wdDutyNextWeek" aria-label="下一週">›</button>
        </div>
        ${staff.length === 0
          ? `<div class="wc-empty">尚無勤務人員。</div>`
          : `<div class="wc-dutytblwrap"><table class="wc-dutytbl"><thead><tr><th class="corner">人員</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`}
        <div class="wc-note">顯示 ${esc(weekLabelOf(st.dutyWeekStart))}；共 ${staff.length} 人 × 7 天。點擊格位可設定班別。</div>
      </section>`;
    const prev = pane.querySelector("#wdDutyPrevWeek");
    if (prev) prev.onclick = () => { st.dutyWeekStart = shiftDateKey(st.dutyWeekStart || todayKey(), -7); resubDutySchedule(ctx, st); };
    const next = pane.querySelector("#wdDutyNextWeek");
    if (next) next.onclick = () => { st.dutyWeekStart = shiftDateKey(st.dutyWeekStart || todayKey(), 7); resubDutySchedule(ctx, st); };
    pane.querySelectorAll("[data-wd-shiftcell]").forEach((b) => {
      b.onclick = () => openDutyShiftPicker(ctx, st, b.getAttribute("data-wd-shiftcell"), b.getAttribute("data-wd-shiftuid"));
    });
    const pdfBtn = pane.querySelector("#wdDutySchedulePdfBtn");
    if (pdfBtn) pdfBtn.onclick = () => openDutyExportPicker(ctx, st, "schedule");
  }

  /* ---- 打卡 ---- */
  function setupDutyPunch(ctx, st, rerender) {
    const cid = ctx.communityId;
    st.dutyPunchDate = st.dutyPunchDate || todayKey();
    clearSubs(st.dutyPunchSubs);
    st.dutyCheckins = {};
    st.dutyCleanCheckins = {};
    st.dutyRequests = [];
    if (!cid) return;
    const dk = st.dutyPunchDate;
    const emit = () => { if (typeof rerender === "function") rerender(); };
    st.dutyPunchSubs.push(checkinsCol(cid).where("workDate", "==", dk).onSnapshot((snap) => {
      const map = {};
      snap.forEach((d) => { const x = d.data() || {}; map[String(x.uid || "")] = x; });
      st.dutyCheckins = map;
      emit();
    }, (err) => { console.warn("duty punch listen failed", err); }));
    st.dutyPunchSubs.push(commRef(cid).collection("clean_checkins").where("workDate", "==", dk).onSnapshot((snap) => {
      const map = {};
      snap.forEach((d) => { const x = d.data() || {}; map[String(x.uid || "")] = x; });
      st.dutyCleanCheckins = map;
      emit();
    }, (err) => { console.warn("duty clean checkins listen failed", err); }));
    st.dutyPunchSubs.push(requestsCol(cid).where("dateKey", "==", dk).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => list.push(d.data() || {}));
      st.dutyRequests = list;
      emit();
    }, (err) => { console.warn("duty requests listen failed", err); }));
  }
  function dutyCheckinScore(c) { return c ? (c.inAt ? 1 : 0) + (c.outAt ? 1 : 0) : -1; }
  function resubDutyPunch(ctx, st) {
    setupDutyPunch(ctx, st, st.dutyRerender);
    if (typeof st.dutyRerender === "function") st.dutyRerender();
  }
  function dutyPunchTag(c, isLeave, dk, today) {
    if (isLeave) return { label: "請假", cls: "leave" };
    if (c && c.inAt && c.outAt) {
      const s = String(c.status || "");
      if (s === "noHandover") return { label: "未交接", cls: "miss" };
      if (s === "noIn") return { label: "未打上班", cls: "miss" };
      if (s === "lateEarly") return { label: "遲到+早退", cls: "miss" };
      if (s === "late") return { label: `遲到 ${Number(c.lateMin) || 0} 分`, cls: "miss" };
      if (s === "early") return { label: `早退 ${Number(c.earlyMin) || 0} 分`, cls: "miss" };
      return { label: "已下班", cls: "done" };
    }
    if (c && c.inAt) return { label: Number(c.lateMin) > 0 ? `上班中（遲到 ${Number(c.lateMin)} 分）` : "上班中", cls: "on" };
    return { label: "未打卡", cls: String(dk) < String(today) ? "miss" : "muted" };
  }
  function renderDutyPunchPane(pane, ctx, st) {
    if (!st.dutyStaffLoaded) { pane.innerHTML = `<section class="wc-card"><div class="wc-empty">載入中…</div></section>`; return; }
    const staff = st.dutyStaff || [];
    const today = todayKey();
    const dk = st.dutyPunchDate || today;
    const cmap = dutyMergedCheckinMap(st);
    const reqs = st.dutyRequests || [];
    const leaveUids = new Set(reqs.filter((r) => String(r.type || "") === "leave").map((r) => String(r.uid || "")));
    const groupHtml = dutyGroups(staff).map((g) => `
      <div class="wc-grouphd">${esc(g.cat)}<span class="n">${g.list.length} 人</span></div>
      <div class="wc-list">${g.list.map((s) => {
        const c = cmap[String(s.id)];
        const tag = dutyPunchTag(c, leaveUids.has(String(s.id)), dk, today);
        const inT = c && c.inAt ? fmtTime(c.inAt) : "—";
        const outT = c && c.outAt ? fmtTime(c.outAt) : "—";
        return `<div class="wc-item">
          <div class="row1">
            <div class="wc-acct">
              ${dutyAvatarHtml(s, "av")}
              <div class="info"><div class="nm">${esc(s.name)}</div><div class="sub">${esc(s.category)}${s.title ? "・" + esc(s.title) : ""}</div></div>
            </div>
            <span class="wc-tag ${tag.cls}">${esc(tag.label)}</span>
          </div>
          <div class="time">上班 ${esc(inT)}　·　下班 ${esc(outT)}</div>
        </div>`;
      }).join("")}</div>`).join("");
    pane.innerHTML = `
      <section class="wc-card">
        <div class="hd"><div><h2>打卡狀況</h2><p>與社區前台勤務打卡同步</p></div><div class="wc-recops"><button class="wc-btn-sm" type="button" id="wdDutyPunchPdfBtn">匯出PDF</button></div></div>
        <div class="wc-datebar" style="margin-bottom:12px;">
          <button class="wc-date-arrow" type="button" id="wdDutyPrevDay" aria-label="前一日">‹</button>
          <div class="wc-weeklabel">${esc(fmtDateKey(dk))}</div>
          <button class="wc-date-arrow" type="button" id="wdDutyNextDay" aria-label="後一日"${dk >= today ? " hidden" : ""}>›</button>
        </div>
        ${staff.length === 0 ? `<div class="wc-empty">尚無勤務人員。</div>` : `<div style="display:grid;gap:10px;">${groupHtml}</div>`}
      </section>`;
    const prev = pane.querySelector("#wdDutyPrevDay");
    if (prev) prev.onclick = () => { st.dutyPunchDate = shiftDateKey(dk, -1); resubDutyPunch(ctx, st); };
    const next = pane.querySelector("#wdDutyNextDay");
    if (next) next.onclick = () => { const k = shiftDateKey(dk, 1); st.dutyPunchDate = k > today ? today : k; resubDutyPunch(ctx, st); };
    const pdfBtn = pane.querySelector("#wdDutyPunchPdfBtn");
    if (pdfBtn) pdfBtn.onclick = () => openDutyExportPicker(ctx, st, "punch");
  }

  /* ---- 匯出 PDF（班表／打卡狀況：可全選、單選或複選「工作」角色帳號） ---- */
  function dutyMergedCheckinMap(st) {
    const cmap = {};
    Object.keys(st.dutyCleanCheckins || {}).forEach((uid) => { cmap[uid] = st.dutyCleanCheckins[uid]; });
    Object.keys(st.dutyCheckins || {}).forEach((uid) => {
      const cur = cmap[uid];
      if (!cur || dutyCheckinScore(st.dutyCheckins[uid]) > dutyCheckinScore(cur)) cmap[uid] = st.dutyCheckins[uid];
    });
    return cmap;
  }
  function dutyPdfHeaderHtml(ctx, title, metaSpans) {
    const cname = String((ctx && (ctx.communityName || ctx.communityId)) || "").trim() || "—";
    return `
      <div class="pdf-hd">
        <div class="pdf-hd-left">
          <div class="pdf-commlabel">社區名稱</div>
          <div class="pdf-commname">${esc(cname)}</div>
        </div>
        <div class="pdf-title">${esc(title)}</div>
      </div>
      <div class="pdf-meta">${(metaSpans || []).map((t) => `<span>${esc(t)}</span>`).join("")}</div>`;
  }
  function dutyPdfNameCell(s) {
    return `<th>${esc(s.name)}<br><span style="font-weight:700;color:#6b7280;font-size:11px;">${esc(s.category)}${s.title ? "・" + esc(s.title) : ""}</span></th>`;
  }
  /* 依日期區間列出月份（YYYY-MM），供查詢 duty_schedules 用 */
  function monthsBetween(startKey, endKey) {
    let a = String(startKey || "").slice(0, 7);
    let b = String(endKey || "").slice(0, 7);
    if (a > b) { const t = a; a = b; b = t; }
    if (!/^\d{4}-\d{2}$/.test(a) || !/^\d{4}-\d{2}$/.test(b)) return [];
    const out = [];
    let y = Number(a.slice(0, 4));
    let m = Number(a.slice(5, 7));
    const by = Number(b.slice(0, 4));
    const bm = Number(b.slice(5, 7));
    while (y < by || (y === by && m <= bm)) {
      out.push(`${y}-${pad2(m)}`);
      m += 1;
      if (m > 12) { m = 1; y += 1; }
      if (out.length > 24) break;
    }
    return out;
  }
  /* 列出起訖日期（含頭尾，上限 92 天） */
  function dateKeysBetween(startKey, endKey) {
    let a = String(startKey || "").trim();
    let b = String(endKey || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return [];
    if (a > b) { const t = a; a = b; b = t; }
    const out = [];
    for (let k = a; k <= b && out.length < 92; k = shiftDateKey(k, 1)) out.push(k);
    return out;
  }
  function dutyDaysOfMonth(mk) {
    const m = String(mk || "").slice(0, 7);
    return /^\d{4}-\d{2}$/.test(m) ? daysInMonth(m) : [];
  }
  function dutyPdfPeriodLabel(days) {
    if (!days.length) return "—";
    const a = days[0];
    const b = days[days.length - 1];
    return a === b ? fmtDateKey(a) : `${fmtDateKey(a)} ～ ${fmtDateKey(b)}`;
  }
  /* 一次取回匯出範圍所需的班表、打卡（含清潔）、請假資料 */
  async function fetchDutyRangeData(cid, days) {
    const out = { sched: {}, merged: {}, leaves: new Set() };
    if (!cid || !days.length) return out;
    const startKey = days[0];
    const endKey = days[days.length - 1];
    const ci = {};
    const cl = {};
    const put = (bag, x) => {
      const uid = String(x.uid || "");
      const dk = String(x.workDate || "");
      if (uid && dk) (bag[dk] = bag[dk] || {})[uid] = x;
    };
    await Promise.all([
      Promise.all(monthsBetween(startKey, endKey).map((mk) => schedulesCol(cid).where("month", "==", mk).get()
        .then((snap) => snap.forEach((d) => { const x = d.data() || {}; out.sched[String(x.dateKey || d.id)] = x.shifts || {}; }))
        .catch(() => {}))),
      checkinsCol(cid).where("workDate", ">=", startKey).where("workDate", "<=", endKey).get()
        .then((snap) => snap.forEach((d) => put(ci, d.data() || {})))
        .catch(() => {}),
      commRef(cid).collection("clean_checkins").where("workDate", ">=", startKey).where("workDate", "<=", endKey).get()
        .then((snap) => snap.forEach((d) => put(cl, d.data() || {})))
        .catch(() => {}),
      requestsCol(cid).where("dateKey", ">=", startKey).where("dateKey", "<=", endKey).get()
        .then((snap) => snap.forEach((d) => {
          const x = d.data() || {};
          if (String(x.type || "") === "leave") out.leaves.add(`${String(x.uid || "")}|${String(x.dateKey || "")}`);
        }))
        .catch(() => {}),
    ]);
    days.forEach((dk) => {
      const m = {};
      Object.keys(cl[dk] || {}).forEach((u) => { m[u] = cl[dk][u]; });
      Object.keys(ci[dk] || {}).forEach((u) => {
        const cur = m[u];
        if (!cur || dutyCheckinScore(ci[dk][u]) > dutyCheckinScore(cur)) m[u] = ci[dk][u];
      });
      out.merged[dk] = m;
    });
    return out;
  }
  function dutyPdfDayHead(days) {
    return days.map((dk) => `<th>${esc(dk.slice(5).replace("-", "/"))}<br><span class="sub">週${esc(weekdayZh(dk))}</span></th>`).join("");
  }
  /* A4 橫式：依日期數動態計算離屏頁面寬度（欄位不壓縮） */
  function dutyPdfPageWidth(kind, days) {
    const n = Math.max(1, (days || []).length);
    const colW = kind === "punch" ? (n > 10 ? 46 : 88) : (n > 10 ? 42 : 64);
    return 92 + n * colW + 80;
  }
  function buildDutySchedulePdfHtml(ctx, staff, days, data, periodLabel) {
    const map = (data && data.sched) || {};
    const dense = days.length > 10;
    const rows = staff.map((s) => {
      const cells = days.map((dk) => {
        const nm = String((map[dk] || {})[s.id] || "").trim();
        return `<td class="sh${nm ? "" : " empty"}">${esc(nm || "—")}</td>`;
      }).join("");
      return `<tr>${dutyPdfNameCell(s)}${cells}</tr>`;
    }).join("");
    return `
      <div class="pdf-doc">
        ${dutyPdfHeaderHtml(ctx, "勤務班表", [
          `期間：${periodLabel}`,
          `人員：${staff.length} 人`,
          `列印：${fmtMsDateTime(Date.now())}`,
        ])}
        <table class="pdf-tbl${dense ? " dense" : ""}">
          <thead><tr><th class="nm-col">人員</th>${dutyPdfDayHead(days)}</tr></thead>
          <tbody>${rows || `<tr><td class="empty" colspan="${days.length + 1}">無資料</td></tr>`}</tbody>
        </table>
        <div class="pdf-foot">本表由社區智慧系統平台產出</div>
      </div>`;
  }
  function buildDutyPunchPdfHtml(ctx, staff, days, data, periodLabel) {
    const merged = (data && data.merged) || {};
    const leaves = (data && data.leaves) || new Set();
    const dense = days.length > 10;
    const today = todayKey();
    const rows = staff.map((s) => {
      const cells = days.map((dk) => {
        const c = (merged[dk] || {})[s.id];
        const tag = dutyPunchTag(c, leaves.has(`${s.id}|${dk}`), dk, today);
        let sub = "";
        if (!dense && c && (c.inAt || c.outAt)) {
          sub = `<span class="tm">${esc(c.inAt ? fmtTime(c.inAt) : "—")}・${esc(c.outAt ? fmtTime(c.outAt) : "—")}</span>`;
        }
        return `<td class="pk">${esc(tag.label)}${sub}</td>`;
      }).join("");
      return `<tr>${dutyPdfNameCell(s)}${cells}</tr>`;
    }).join("");
    return `
      <div class="pdf-doc">
        ${dutyPdfHeaderHtml(ctx, "打卡狀況", [
          `期間：${periodLabel}`,
          `人員：${staff.length} 人`,
          `列印：${fmtMsDateTime(Date.now())}`,
        ])}
        <table class="pdf-tbl${dense ? " dense" : ""}">
          <thead><tr><th class="nm-col">人員</th>${dutyPdfDayHead(days)}</tr></thead>
          <tbody>${rows || `<tr><td class="empty" colspan="${days.length + 1}">無資料</td></tr>`}</tbody>
        </table>
        <div class="pdf-foot">本表由社區智慧系統平台產出</div>
      </div>`;
  }
  function openDutyExportPicker(ctx, st, kind) {
    const staff = st.dutyStaff || [];
    if (!staff.length) { toast("尚無勤務人員", true); return; }
    const label = kind === "schedule" ? "勤務班表" : "打卡狀況";
    const groups = dutyGroups(staff);
    const itemsHtml = groups.map((g) => `
      <div style="font-size:12px;font-weight:900;color:var(--wc-muted);margin:2px 0 0;">${esc(g.cat)}</div>
      ${g.list.map((s) => `
        <label style="display:flex;align-items:center;gap:10px;padding:9px 11px;border:1px solid var(--wc-line);border-radius:12px;font-size:15px;font-weight:800;cursor:pointer;">
          <input type="checkbox" data-wd-exp-uid="${esc(String(s.id))}" checked style="width:18px;height:18px;flex:0 0 auto;" />
          <span style="min-width:0;">${esc(s.name)}<span style="color:var(--wc-muted);font-size:12px;font-weight:700;">　${esc(s.category)}${s.title ? "・" + esc(s.title) : ""}</span></span>
        </label>`).join("")}
    `).join("");
    /* 預設篩選＝目前檢視範圍 */
    const defStart = kind === "schedule" ? (st.dutyWeekStart || todayKey()) : (st.dutyPunchDate || todayKey());
    const defEnd = kind === "schedule" ? shiftDateKey(defStart, 6) : defStart;
    const defMonth = String(defStart).slice(0, 7);
    const m = openDutyModal(`
      <div class="wc-modalhd"><h3>匯出PDF｜${esc(label)}</h3></div>
      <div class="wc-modalbd">
        <div class="wc-modalnote">選擇要匯出的「工作」角色帳號，可全選、單選或複選；輸出為 A4 橫式。</div>
        <div class="wc-seg" data-wd-exp-mode>
          <button type="button" class="wc-seg-btn" data-wd-exp-mode-btn="month">依月份</button>
          <button type="button" class="wc-seg-btn active" data-wd-exp-mode-btn="range">日期區間</button>
        </div>
        <div class="wc-field" data-wd-exp-pane="month" hidden>
          <label>月份</label>
          <input type="month" data-wd-exp-month value="${esc(defMonth)}" />
        </div>
        <div class="wc-field" data-wd-exp-pane="range">
          <label>日期區間</label>
          <div style="display:flex;align-items:center;gap:8px;">
            <input type="date" data-wd-exp-start value="${esc(defStart)}" />
            <span style="color:var(--wc-muted);font-weight:900;flex:0 0 auto;">～</span>
            <input type="date" data-wd-exp-end value="${esc(defEnd)}" />
          </div>
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="wc-btn-sm" data-wd-exp-all="1" style="margin-top:0;flex:1 1 0;text-align:center;">全選</button>
          <button type="button" class="wc-btn-sm" data-wd-exp-none="1" style="margin-top:0;flex:1 1 0;text-align:center;">全不選</button>
        </div>
        <div style="display:grid;gap:8px;">${itemsHtml}</div>
      </div>
      <div class="wc-modalfoot">
        <button class="wc-btn ghost" type="button" data-wd-exp-cancel="1">取消</button>
        <button class="wc-btn primary" type="button" data-wd-exp-ok="1">匯出PDF</button>
      </div>`);
    let mode = "range";
    const modeBtns = Array.from(m.card.querySelectorAll("[data-wd-exp-mode-btn]"));
    const panes = { month: m.card.querySelector('[data-wd-exp-pane="month"]'), range: m.card.querySelector('[data-wd-exp-pane="range"]') };
    const setMode = (next) => {
      mode = next === "month" ? "month" : "range";
      modeBtns.forEach((b) => b.classList.toggle("active", b.getAttribute("data-wd-exp-mode-btn") === mode));
      if (panes.month) panes.month.hidden = mode !== "month";
      if (panes.range) panes.range.hidden = mode !== "range";
    };
    modeBtns.forEach((b) => { b.onclick = () => setMode(b.getAttribute("data-wd-exp-mode-btn")); });
    const boxes = () => Array.from(m.card.querySelectorAll("[data-wd-exp-uid]"));
    const allBtn = m.card.querySelector("[data-wd-exp-all]");
    if (allBtn) allBtn.onclick = () => boxes().forEach((b) => { b.checked = true; });
    const noneBtn = m.card.querySelector("[data-wd-exp-none]");
    if (noneBtn) noneBtn.onclick = () => boxes().forEach((b) => { b.checked = false; });
    const cancelBtn = m.card.querySelector("[data-wd-exp-cancel]");
    if (cancelBtn) cancelBtn.onclick = () => m.close();
    const okBtn = m.card.querySelector("[data-wd-exp-ok]");
    if (okBtn) okBtn.onclick = async () => {
      const ids = boxes().filter((b) => b.checked).map((b) => b.getAttribute("data-wd-exp-uid"));
      if (!ids.length) { toast("請至少選擇一位人員", true); return; }
      let days = [];
      if (mode === "month") {
        days = dutyDaysOfMonth((m.card.querySelector("[data-wd-exp-month]") || {}).value);
        if (!days.length) { toast("請選擇月份", true); return; }
      } else {
        const s = (m.card.querySelector("[data-wd-exp-start]") || {}).value;
        const e = (m.card.querySelector("[data-wd-exp-end]") || {}).value;
        days = dateKeysBetween(s, e);
        if (!days.length) { toast("請選擇有效的日期區間", true); return; }
      }
      const selSet = new Set(ids.map(String));
      const selStaff = staff.filter((s) => selSet.has(String(s.id)));
      const periodLabel = dutyPdfPeriodLabel(days);
      okBtn.disabled = true;
      okBtn.textContent = "產生中…";
      try {
        const data = await fetchDutyRangeData(ctx.communityId, days);
        const html = kind === "schedule"
          ? buildDutySchedulePdfHtml(ctx, selStaff, days, data, periodLabel)
          : buildDutyPunchPdfHtml(ctx, selStaff, days, data, periodLabel);
        const pad = (k) => String(k).replace(/[^\d]/g, "");
        const stamp = days.length > 1 ? `${pad(days[0])}_${pad(days[days.length - 1])}` : pad(days[0]);
        m.close();
        await renderDutyPdf(html, `${label}_${stamp}.pdf`, { orientation: "landscape", pageWidth: dutyPdfPageWidth(kind, days) });
      } catch (e) {
        console.warn("export duty pdf failed", e);
        okBtn.disabled = false;
        okBtn.textContent = "匯出PDF";
        toast("產生 PDF 失敗，請稍後再試", true);
      }
    };
  }

  /* ---- 帳號 ---- */
  /* 幹部頁可新增社區勤務帳號（與前台共用同一份 users 資料） */
  async function sha256Hex(text) {
    const v = String(text || "");
    const c = window.crypto && window.crypto.subtle ? window.crypto : null;
    if (!c) return "";
    const data = new TextEncoder().encode(v);
    const buf = await c.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  function normalizePhoneDigits(v) { return String(v || "").replace(/[^\d]/g, ""); }
  function getSecondaryAuth() {
    const fb = window.firebase;
    if (!fb || !fbConfig) return null;
    try { return fb.app("nwapp-secondary").auth(); }
    catch { try { return fb.initializeApp(fbConfig, "nwapp-secondary").auth(); } catch { return null; } }
  }
  async function createDutyAuthUser(email, password) {
    const a = getSecondaryAuth();
    if (!a) throw new Error("no-secondary-auth");
    const cred = await a.createUserWithEmailAndPassword(String(email || ""), String(password || ""));
    const uid = cred && cred.user ? String(cred.user.uid) : "";
    if (!uid) throw new Error("no-uid");
    return uid;
  }
  async function upsertDutyUserLookup({ phoneNormalized, email, phone, uid, community, role }) {
    const key = normalizePhoneDigits(phoneNormalized);
    if (!key) return;
    await db.collection("user_lookup").doc(key).set({
      uid: String(uid || ""), email: String(email || ""), phone: String(phone || ""),
      phoneNormalized: key, community: String(community || ""), communityCode: "",
      role: String(role || ""), updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  }
  function dutyAccountErrMsg(err) {
    const code = String((err && err.code) || "");
    if (code.includes("email-already-in-use")) return "此帳號（Email）已被使用。";
    if (code.includes("invalid-email")) return "Email 格式不正確。";
    if (code.includes("weak-password")) return "密碼強度不足（至少 6 碼）。";
    if (code.includes("permission-denied")) return "權限不足，無法建立帳號。";
    const msg = String((err && err.message) || "");
    if (msg === "no-secondary-auth") return "無法建立帳號（認證服務未就緒）。";
    return msg || "建立失敗，請稍後再試。";
  }
  function ensureDutyAccountModal() {
    let modal = document.getElementById("wdDutyAccountModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "wdDutyAccountModal";
    modal.hidden = true;
    const cats = DUTY_CATEGORY_ORDER.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    modal.innerHTML = `
      <div class="modal-backdrop" data-wd-acct-close="1"></div>
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="wdDutyAccountTitle">
        <div class="modal-hd">
          <h3 class="modal-title" id="wdDutyAccountTitle">新增勤務帳號</h3>
          <button class="modal-close" type="button" data-wd-acct-close="1" aria-label="關閉">×</button>
        </div>
        <form id="wdDutyAccountForm">
          <div class="modal-body">
            <div class="wc-field"><label>社區名稱</label><div id="wdAcctCommunity" style="padding:11px 12px;border-radius:12px;border:1px solid var(--wc-line);font-size:16px;font-weight:700;background:#f3f4f6;color:var(--wc-ink);">—</div></div>
            <div class="wc-field"><label for="wdAcctName">姓名</label><input id="wdAcctName" type="text" autocomplete="off" required /></div>
            <div class="wc-field"><label for="wdAcctCategory">職別</label><select id="wdAcctCategory" required>${cats}</select></div>
            <div class="wc-field"><label for="wdAcctEmail">帳號（Email）</label><input id="wdAcctEmail" type="email" autocomplete="off" inputmode="email" required /></div>
            <div class="wc-field"><label for="wdAcctPhone">手機號碼</label><input id="wdAcctPhone" type="tel" autocomplete="off" inputmode="tel" /></div>
            <div class="wc-field"><label for="wdAcctPassword">密碼</label><input id="wdAcctPassword" type="password" autocomplete="new-password" required /></div>
            <div id="wdDutyAccountStatus" hidden style="font-size:13px;font-weight:800;line-height:1.5;"></div>
          </div>
          <div class="modal-ft">
            <button class="btn" type="button" data-wd-acct-close="1">取消</button>
            <button class="btn btn-primary" type="submit" id="wdDutyAccountSubmit">建立帳號</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(modal);
    return modal;
  }
  function openDutyAccountModal(ctx, onCreated) {
    const modal = ensureDutyAccountModal();
    const form = modal.querySelector("#wdDutyAccountForm");
    const statusEl = modal.querySelector("#wdDutyAccountStatus");
    const submit = modal.querySelector("#wdDutyAccountSubmit");
    const setStatus = (msg, isErr) => {
      if (!statusEl) return;
      statusEl.textContent = msg || "";
      statusEl.hidden = !msg;
      statusEl.style.color = isErr ? "#b91c1c" : "#15803d";
    };
    form.reset();
    setStatus("");
    const commEl = modal.querySelector("#wdAcctCommunity");
    if (commEl) {
      const cname = String((ctx && (ctx.communityName || ctx.communityId)) || "").trim();
      commEl.textContent = cname || "—";
    }
    const close = () => { modal.hidden = true; document.body.style.overflow = ""; };
    modal.querySelectorAll("[data-wd-acct-close]").forEach((b) => { b.onclick = close; });
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    const nameEl = modal.querySelector("#wdAcctName");
    if (nameEl) setTimeout(() => { try { nameEl.focus(); } catch {} }, 60);

    form.onsubmit = async (e) => {
      e.preventDefault();
      const name = String(modal.querySelector("#wdAcctName").value || "").trim();
      const category = String(modal.querySelector("#wdAcctCategory").value || "").trim();
      const email = String(modal.querySelector("#wdAcctEmail").value || "").trim();
      const phone = String(modal.querySelector("#wdAcctPhone").value || "").trim();
      const password = String(modal.querySelector("#wdAcctPassword").value || "");
      if (!name) { setStatus("請填寫姓名。", true); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setStatus("Email 格式不正確。", true); return; }
      if (password.length < 6) { setStatus("密碼至少 6 碼。", true); return; }
      const cid = ctx && ctx.communityId;
      if (!cid) { setStatus("缺少社區資訊。", true); return; }
      setStatus("");
      submit.disabled = true;
      submit.textContent = "建立中…";
      try {
        const uid = await createDutyAuthUser(email, password);
        const phoneNormalized = normalizePhoneDigits(phone);
        const passwordHash = await sha256Hex(password);
        const payload = {
          role: "工作",
          category,
          displayName: name,
          username: email,
          email,
          community: cid,
          communityIds: [cid],
          enabled: true,
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        };
        if (phone) payload.phone = phone;
        if (phoneNormalized) payload.phoneNormalized = phoneNormalized;
        if (passwordHash) {
          payload.passwordHash = passwordHash;
          payload.passwordHashAlg = "SHA-256";
          payload.passwordUpdatedAt = firebase.firestore.FieldValue.serverTimestamp();
        }
        await db.collection("users").doc(uid).set(payload, { merge: true });
        await upsertDutyUserLookup({ phoneNormalized, email, phone, uid, community: cid, role: "工作" }).catch(() => {});
        submit.disabled = false;
        submit.textContent = "建立帳號";
        close();
        toast(`已新增勤務帳號：${name}`);
        if (typeof onCreated === "function") onCreated();
      } catch (err) {
        console.warn("create duty account failed", err);
        submit.disabled = false;
        submit.textContent = "建立帳號";
        setStatus(dutyAccountErrMsg(err), true);
      }
    };
  }
  function renderDutyAccountsPane(pane, ctx, st) {
    if (!st.dutyStaffLoaded) { pane.innerHTML = `<section class="wc-card"><div class="wc-empty">載入中…</div></section>`; return; }
    const staff = st.dutyStaff || [];
    const canAdd = String((ctx && ctx.role) || "").trim() === "company";
    const body = dutyGroups(staff).map((g) => `
      <div class="wc-grouphd">${esc(g.cat)}<span class="n">${g.list.length} 人</span></div>
      <div class="wc-list">${g.list.map((s) => `
        <div class="wc-item">
          <div class="wc-acct">
            ${dutyAvatarHtml(s, "av")}
            <div class="info">
              <div class="nm">${esc(s.name)}</div>
              <div class="sub">${esc(s.category)}${s.title ? "・" + esc(s.title) : ""}</div>
            </div>
            ${(s.email || s.phone) ? `<div style="margin-left:auto;text-align:right;flex:0 1 auto;min-width:0;">
              ${s.email ? `<div class="sub" style="word-break:break-all;">${esc(s.email)}</div>` : ""}
              ${s.phone ? `<div class="sub">${esc(s.phone)}</div>` : ""}
            </div>` : ""}
          </div>
        </div>`).join("")}</div>`).join("");
    pane.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div><h2>勤務帳號</h2><p>社區勤務人員清單，共 ${staff.length} 人</p></div>
          ${canAdd ? `<button class="wc-btn-sm" type="button" id="wdDutyAcctAdd">＋ 新增帳號</button>` : ""}
        </div>
        ${staff.length === 0
          ? `<div class="wc-empty">尚無勤務人員。${canAdd ? "<br />點擊右上角「＋ 新增帳號」建立。" : ""}</div>`
          : `<div style="display:grid;gap:10px;">${body}</div>`}
      </section>`;
    const addBtn = pane.querySelector("#wdDutyAcctAdd");
    if (addBtn) addBtn.onclick = () => openDutyAccountModal(ctx, () => loadDutyStaff(ctx.communityId, st, st.dutyRerender));
  }

  /* ---- 設定（與社區前台勤務設定相同） ---- */
  const DEFAULT_ROLE_SHIFTS = {
    "總幹事": [{ name: "早班", start: "08:00", end: "17:00" }, { name: "晚班", start: "13:00", end: "22:00" }],
    "秘書": [{ name: "早班", start: "08:00", end: "17:00" }, { name: "晚班", start: "13:00", end: "22:00" }],
    "清潔": [{ name: "早班", start: "07:00", end: "16:00" }, { name: "晚班", start: "12:00", end: "21:00" }],
    "機電": [{ name: "早班", start: "08:00", end: "17:00" }, { name: "晚班", start: "13:00", end: "22:00" }],
    "保全": [{ name: "日班", start: "07:00", end: "19:00" }, { name: "夜班", start: "19:00", end: "07:00" }],
  };
  function dutyRoleShiftRows(item) {
    const it = item || {};
    return `
      <div data-wd-rsrow style="display:grid;gap:6px;border:1px solid var(--wc-line);border-radius:12px;padding:8px;">
        <input type="text" data-wd-rsname value="${esc(it.name || "")}" placeholder="班別名稱（如：早班）" />
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <input type="time" data-wd-rsstart value="${esc(it.start || "")}" aria-label="上班時間" />
          <input type="time" data-wd-rsend value="${esc(it.end || "")}" aria-label="下班時間" />
        </div>
        <button class="wc-btn-sm danger" type="button" data-wd-rsdel style="margin-top:0;justify-self:start;">刪除</button>
      </div>`;
  }
  function renderDutySettingsPane(pane, ctx, st) {
    const s = st.dutySettings || mergedDuty(null);
    const rs = s.roleShifts || {};
    const groups = DUTY_CATEGORY_ORDER.map((cat) => {
      const list = (rs[cat] && rs[cat].length) ? rs[cat] : (DEFAULT_ROLE_SHIFTS[cat] || []);
      const rows = (list.length ? list : [null]).map((x) => dutyRoleShiftRows(x)).join("");
      return `<div class="wc-field" data-wd-rsgroup="${esc(cat)}">
        <label>${esc(cat)}</label>
        <div data-wd-rsrows style="display:grid;gap:8px;">${rows}</div>
        <button class="wc-btn-sm" type="button" data-wd-rsadd style="margin-top:2px;justify-self:start;">＋ 新增班別</button>
      </div>`;
    }).join("");
    const WIN_LABEL = { inBefore: "上班前", inAfter: "上班後", outBefore: "下班前", outAfter: "下班後" };
    const GWIN_LABEL = { inBefore: "接班前", inAfter: "接班後", outBefore: "交班前", outAfter: "交班後" };
    const numField = (id, label, v, ph) => `<div class="wc-field" style="margin-bottom:0;"><label>${esc(label)}</label><input id="${id}" type="number" min="0" value="${esc(String(v))}" placeholder="${esc(ph || "")}" /></div>`;
    const winGroup = (prefix, title, labels, w) => `
      <div class="wc-field">
        <label>${esc(title)}</label>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          ${["inBefore", "inAfter", "outBefore", "outAfter"].map((k) => numField(`wdCfg${prefix}_${k}`, labels[k], w[k], "分鐘")).join("")}
        </div>
      </div>`;
    pane.innerHTML = `
      <section class="wc-card">
        <div class="hd"><div><h2>勤務設定</h2><p>與社區前台勤務設定同步</p></div></div>
        <div class="wc-note" style="text-align:left;margin:0 0 12px;">分別為「總幹事、秘書、清潔、機電、保全」設定各自的班別與上下班時間；排班時將依人員角色提供對應班別，並可選「假別」標記請假。</div>
        <div style="display:grid;gap:12px;">${groups}</div>
        <div class="wc-field"><label>假別（逗號分隔）</label><input id="wdCfgLeaves" type="text" value="${esc((s.leaveTypes || []).join(","))}" placeholder="特休,事假,病假,公假,婚假,喪假,產假,其他" /></div>
        <div class="wc-field"><label>假日別（逗號分隔）</label><input id="wdCfgHolidays" type="text" value="${esc((s.holidayTypes || []).join(","))}" placeholder="例假,休假" /></div>
        <div class="wc-field"><label>出勤規則（適用於總幹事／秘書／清潔／機電；保全另有交接窗）</label>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            ${numField("wdCfg_break", "休息扣除（分鐘）", s.breakMinutes, "0＝不扣")}
            ${numField("wdCfg_grace", "遲到／早退緩衝（分鐘）", s.graceMinutes, "10")}
            ${numField("wdCfg_ot", "加班起算（逾時分鐘）", s.otAfterMinutes, "30")}
          </div>
        </div>
        ${winGroup("pw", "一般打卡時間窗", WIN_LABEL, s.punchWindow || {})}
        ${winGroup("gw", "保全交接時間窗", GWIN_LABEL, s.guardPunchWindow || {})}
        <div class="wc-field"><label>需交接的職別（逗號分隔）</label><input id="wdCfgHandover" type="text" value="${esc((s.needHandover || []).join(","))}" placeholder="保全" /></div>
        <div class="wc-field"><label>備註／注意事項</label><textarea id="wdCfgNote" placeholder="例如：現場人員須於上班前 10 分鐘至管理室簽到">${esc(s.note || "")}</textarea></div>
        <button class="wc-btn primary" type="button" id="wdDutySetSave">儲存設定</button>
      </section>`;
    pane.addEventListener("click", (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      const add = t.closest("[data-wd-rsadd]");
      if (add) {
        const grp = add.closest("[data-wd-rsgroup]");
        const rows = grp && grp.querySelector("[data-wd-rsrows]");
        if (rows) {
          rows.insertAdjacentHTML("beforeend", dutyRoleShiftRows(null));
          const inp = rows.lastElementChild && rows.lastElementChild.querySelector("[data-wd-rsname]");
          if (inp) inp.focus();
        }
        return;
      }
      const del = t.closest("[data-wd-rsdel]");
      if (del) {
        const row = del.closest("[data-wd-rsrow]");
        const box = row && row.parentNode;
        if (row) row.remove();
        if (box && !box.querySelector("[data-wd-rsrow]")) box.insertAdjacentHTML("beforeend", dutyRoleShiftRows(null));
      }
    });
    const saveBtn = pane.querySelector("#wdDutySetSave");
    if (saveBtn) saveBtn.onclick = () => saveDutySettings(ctx, st, pane, saveBtn);
  }
  async function saveDutySettings(ctx, st, pane, saveBtn) {
    const cid = ctx && ctx.communityId;
    if (!cid) return;
    const s = st.dutySettings || mergedDuty(null);
    const splitList = (v) => String(v || "").split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
    const valOf = (sel) => { const el = pane.querySelector(sel); return el ? String(el.value || "") : ""; };
    const collectRoleShifts = () => {
      const out = {};
      DUTY_CATEGORY_ORDER.forEach((cat) => {
        const grp = pane.querySelector(`[data-wd-rsgroup="${cat}"]`);
        const list = [];
        const seen = new Set();
        if (grp) grp.querySelectorAll("[data-wd-rsrow]").forEach((row) => {
          const name = String((row.querySelector("[data-wd-rsname]") || {}).value || "").trim();
          if (!name || seen.has(name)) return;
          seen.add(name);
          list.push({
            name,
            start: String((row.querySelector("[data-wd-rsstart]") || {}).value || "").trim(),
            end: String((row.querySelector("[data-wd-rsend]") || {}).value || "").trim(),
          });
        });
        out[cat] = list.length ? list : (DEFAULT_ROLE_SHIFTS[cat] || []).map((x) => Object.assign({}, x));
      });
      return out;
    };
    const numVal = (sel, fallback) => {
      const n = Number(valOf(sel));
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    const winVal = (prefix, fb) => {
      const out = {};
      Object.keys(fb).forEach((k) => { out[k] = numVal(`#wdCfg${prefix}_${k}`, fb[k]); });
      return out;
    };
    const roleShifts = collectRoleShifts();
    const union = [];
    DUTY_CATEGORY_ORDER.forEach((cat) => (roleShifts[cat] || []).forEach((x) => { if (x && x.name && union.indexOf(x.name) < 0) union.push(x.name); }));
    const leaveTypes = splitList(valOf("#wdCfgLeaves"));
    const holidayTypes = splitList(valOf("#wdCfgHolidays"));
    const needHandover = splitList(valOf("#wdCfgHandover"));
    const firstWithTime = DUTY_CATEGORY_ORDER.reduce((acc, cat) => acc || (roleShifts[cat] || []).find((x) => x.start && x.end), null);
    const payload = {
      workStart: String((firstWithTime && firstWithTime.start) || s.workStart || DEFAULT_DUTY.workStart),
      workEnd: String((firstWithTime && firstWithTime.end) || s.workEnd || DEFAULT_DUTY.workEnd),
      roleShifts,
      shifts: union.length ? union : DEFAULT_DUTY.shifts.slice(),
      leaveTypes: leaveTypes.length ? leaveTypes : DEFAULT_DUTY.leaveTypes.slice(),
      holidayTypes: holidayTypes.length ? holidayTypes : DEFAULT_DUTY.holidayTypes.slice(),
      note: valOf("#wdCfgNote").trim(),
      breakMinutes: numVal("#wdCfg_break", DEFAULT_DUTY.breakMinutes),
      graceMinutes: numVal("#wdCfg_grace", DEFAULT_DUTY.graceMinutes),
      otAfterMinutes: numVal("#wdCfg_ot", DEFAULT_DUTY.otAfterMinutes),
      punchWindow: winVal("pw", DEFAULT_DUTY.punchWindow),
      guardPunchWindow: winVal("gw", DEFAULT_DUTY.guardPunchWindow),
      needHandover: needHandover.length ? needHandover : DEFAULT_DUTY.needHandover.slice(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedBy: String((ctx && ctx.userName) || ""),
    };
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "儲存中…"; }
    try {
      await dutySettingRef(cid).set(payload, { merge: false });
      toast("已儲存勤務設定");
    } catch (e) {
      console.warn("save duty settings failed", e);
      toast("儲存設定失敗", true);
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "儲存設定"; }
    }
  }

  /* ==================================================================== */
  /* 勤務獎懲（開單／單據）                                                  */
  /* ==================================================================== */
  const AWARD_LEVELS = {
    reward: ["嘉獎", "記小功", "記大功", "獎金"],
    punish: ["警告", "記小過", "記大過", "罰款"],
  };
  /* 需另填金額的等級 */
  const AWARD_AMOUNT_LEVELS = ["獎金", "罰款"];
  /* 常見事由（依獎勵／懲罰分類） */
  const AWARD_REASONS = {
    reward: ["工作表現優良", "主動協助同仁", "服務態度良好", "配合度良好", "拾金不昧", "維護社區安全有功", "環境維護優良", "圓滿完成交辦事項"],
    punish: ["遲到早退", "曠職", "值勤不力", "擅離職守", "未依規定交接班", "未依規定穿著制服", "服務態度不佳", "違反工作紀律"],
  };
  function awardTypeLabel(t) { return String(t) === "punish" ? "懲罰" : "獎勵"; }
  function awardLevels(t) { return AWARD_LEVELS[String(t) === "punish" ? "punish" : "reward"]; }
  function awardReasons(t) { return AWARD_REASONS[String(t) === "punish" ? "punish" : "reward"]; }
  function fmtAmount(n) { return "NT$" + Number(n || 0).toLocaleString("zh-TW"); }

  /* 覆核人員名單：目前為系統管理員「王騰毅」；僅系統管理員可覆核，覆核通過單據才生效 */
  const AWARD_REVIEWERS = [{ name: "王騰毅", title: "系統管理員" }];
  function defaultAwardReviewer() { return AWARD_REVIEWERS[0] || { name: "", title: "" }; }
  function canReviewAward(ctx) { return !!(ctx && isSystemAdmin(ctx.profile, ctx.user)); }
  function awardReviewStatusLabel(s) { return String(s) === "approved" ? "已覆核・生效" : "待覆核"; }

  /* 開單權限：幹部類別或系統管理員 */
  function canIssueAward(ctx) {
    if (!ctx) return false;
    if (String(ctx.role || "").trim() === "company") return true;
    return isSystemAdmin(ctx.profile, ctx.user);
  }

  function fmtMsDateTime(ms) {
    if (!ms) return "—";
    const d = new Date(ms);
    if (isNaN(d.getTime())) return "—";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function localInputValue(ms) {
    const d = ms ? new Date(ms) : new Date();
    if (isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function pickDutyAward(d) {
    const v = d.data() || {};
    const atMs = Number(v.atMs) || msOf(v.at);
    return {
      id: d.id,
      type: String(v.type || "reward"),
      level: String(v.level || ""),
      subjectId: String(v.subjectId || ""),
      subjectName: String(v.subjectName || ""),
      subjectCategory: String(v.subjectCategory || ""),
      subjectTitle: String(v.subjectTitle || ""),
      atMs,
      atText: String(v.atText || "") || fmtMsDateTime(atMs),
      reason: String(v.reason || ""),
      note: String(v.note || ""),
      amount: Number(v.amount) || 0,
      createdBy: String(v.createdBy || ""),
      createdById: String(v.createdById || ""),
      /* 覆核狀態：無此欄位視為尚未覆核（待覆核） */
      reviewStatus: v.reviewStatus ? String(v.reviewStatus) : "pending",
      reviewerName: String(v.reviewerName || "") || defaultAwardReviewer().name,
      reviewedBy: String(v.reviewedBy || ""),
      reviewedAtMs: Number(v.reviewedAtMs) || msOf(v.reviewedAt),
      notified: !!v.notifiedAt,
    };
  }

  function setupDutyAward(ctx, st, rerender) {
    const cid = ctx && ctx.communityId;
    clearSubs(st.dutyAwardSubs);
    st.dutyAwardSubs = [];
    if (!cid) { st.dutyAwards = []; st.dutyAwardsLoaded = true; return; }
    const u = dutyAwardsCol(cid).orderBy("atMs", "desc").limit(300).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => list.push(pickDutyAward(d)));
      st.dutyAwards = list;
      st.dutyAwardsLoaded = true;
      if (typeof rerender === "function") rerender();
    }, (err) => {
      console.warn("duty award listen failed", err);
      st.dutyAwards = st.dutyAwards || [];
      st.dutyAwardsLoaded = true;
      if (typeof rerender === "function") rerender();
    });
    st.dutyAwardSubs.push(u);
  }

  /* 通用彈窗：回傳 { wrap, card, close } */
  function openDutyModal(innerHtml) {
    const wrap = document.createElement("div");
    wrap.className = "wc-modalwrap";
    wrap.innerHTML = `<div class="wc-modalcard">${innerHtml}</div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    return { wrap, card: wrap.querySelector(".wc-modalcard"), close };
  }

  /* 通用確認彈窗：回傳 Promise<boolean>（true＝確定） */
  function confirmDutyModal(message, opts) {
    const o = opts || {};
    const m = openDutyModal(`
      <div class="wc-modalhd"><h3>${esc(o.title || "確認")}</h3></div>
      <div class="wc-modalbd"><p style="margin:0;line-height:1.7;">${esc(message)}</p></div>
      <div class="wc-modalfoot">
        <button class="wc-btn ghost" type="button" data-cf-cancel="1">${esc(o.cancelText || "取消")}</button>
        <button class="wc-btn primary" type="button" data-cf-ok="1">${esc(o.okText || "確定")}</button>
      </div>`);
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (settled) return; settled = true; m.close(); resolve(v); };
      m.card.querySelector("[data-cf-cancel]").onclick = () => done(false);
      m.card.querySelector("[data-cf-ok]").onclick = () => done(true);
      m.wrap.addEventListener("click", (e) => { if (e.target === m.wrap) done(false); });
    });
  }

  /* 依需求載入外部／本地腳本（同一網址僅載入一次） */
  const _dutyScriptCache = {};
  function loadDutyScriptOnce(url) {
    const key = String(url || "");
    if (!key) return Promise.reject(new Error("bad-url"));
    if (_dutyScriptCache[key]) return _dutyScriptCache[key];
    _dutyScriptCache[key] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = key;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { delete _dutyScriptCache[key]; reject(new Error(`load-failed:${key}`)); };
      document.head.appendChild(s);
    });
    return _dutyScriptCache[key];
  }
  async function ensureDutyPdfViewer() {
    if (typeof window.openPdfViewer === "function") return;
    try { await loadDutyScriptOnce("js/pdf-viewer-launcher.js?v=5"); } catch (e) { console.warn("pdf viewer loader failed", e); }
  }
  /* 產生 A4 PDF（預設直式；傳 opts={orientation:"landscape",pageWidth} 可輸出橫式），最後交給預覽頁 */
  async function renderDutyPdf(innerHtml, filename, opts) {
    const o = opts || {};
    const landscape = o.orientation === "landscape";
    if (!window.html2canvas) await loadDutyScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
    const h2c = window.html2canvas;
    if (!h2c) throw new Error("html2canvas 未載入");
    const host = document.createElement("div");
    host.className = "wc-pdfhost";
    const page = document.createElement("div");
    page.className = "wc-pdfpage" + (landscape ? " landscape" : "");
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
      let drawW = pageW;
      let drawH = rawH;
      if (pages > 1 && rawH - (pages - 1) * pageH < pageH * 0.5) {
        pages -= 1;
        drawH = pages * pageH - 2;
        drawW = drawH / ratio;
        if (drawW > pageW) { drawW = pageW; drawH = drawW * ratio; }
      }
      const offsetX = (pageW - drawW) / 2;
      for (let p = 0; p < pages; p++) {
        if (p > 0) pdf.addPage();
        pdf.addImage(imgData, "JPEG", offsetX, -p * pageH, drawW, drawH);
      }
      const dataUri = pdf.output("datauristring");
      await ensureDutyPdfViewer();
      if (typeof window.openPdfViewer === "function") { window.openPdfViewer(dataUri, filename); return; }
      const a = document.createElement("a");
      a.href = dataUri;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  }

  function buildAwardPdfHtml(x, meta) {
    const m = meta || {};
    const isPunish = x.type === "punish";
    const typeLabel = awardTypeLabel(x.type);
    return `
      <div class="pdf-doc">
        <div class="pdf-hd">
          <div class="pdf-hd-left">
            <div class="pdf-commlabel">社區名稱</div>
            <div class="pdf-commname">${esc(m.communityName || "—")}</div>
          </div>
          <div class="pdf-title">${esc(typeLabel)}單據</div>
        </div>
        <div class="pdf-meta">
          <span>開立人：${esc(x.createdBy || m.createdBy || "—")}</span>
          <span>列印：${esc(fmtMsDateTime(Date.now()))}</span>
        </div>
        <table class="pdf-tbl">
          <tbody>
            <tr>
              <th style="width:104px;">對象</th><td>${esc(x.subjectName || "—")}</td>
              <th style="width:104px;">職別</th><td>${esc(x.subjectCategory || "—")}${x.subjectTitle ? "・" + esc(x.subjectTitle) : ""}</td>
            </tr>
            <tr>
              <th>日期時間</th><td>${esc(x.atText || "—")}</td>
              <th>方式</th><td style="color:${isPunish ? "#b91c1c" : "#15803d"};font-weight:900;">${esc(typeLabel)}・${esc(x.level || "—")}${Number(x.amount) > 0 ? "（" + esc(fmtAmount(x.amount)) + "）" : ""}</td>
            </tr>
            <tr>
              <th>事由</th><td colspan="3" style="white-space:pre-wrap;line-height:1.7;">${esc(x.reason || "—")}</td>
            </tr>
            ${x.note ? `<tr><th>說明</th><td colspan="3" style="white-space:pre-wrap;line-height:1.7;">${esc(x.note)}</td></tr>` : ""}
            <tr>
              <th>覆核</th>
              <td colspan="3">${esc(x.reviewerName || "—")}（${esc(awardReviewStatusLabel(x.reviewStatus))}${x.reviewedAtMs ? "・" + esc(fmtMsDateTime(x.reviewedAtMs)) : ""}）</td>
            </tr>
          </tbody>
        </table>
        <table class="pdf-tbl" style="margin-top:18px;">
          <thead><tr><th>開立人</th><th>覆核人</th><th>社區主管</th><th>當事人簽收</th></tr></thead>
          <tbody><tr><td style="height:72px;"></td><td></td><td></td><td></td></tr></tbody>
        </table>
        <div class="pdf-foot">本單據由社區智慧系統平台產出</div>
      </div>`;
  }

  async function exportAwardPdf(ctx, st, id) {
    const x = (st.dutyAwards || []).find((a) => String(a.id) === String(id));
    if (!x) { toast("找不到此獎懲單", true); return; }
    if (String(x.reviewStatus) !== "approved") { toast("尚未覆核通過，無法產生單據", true); return; }
    try {
      const html = buildAwardPdfHtml(x, {
        communityName: String((ctx && (ctx.communityName || ctx.communityId)) || ""),
        createdBy: String((ctx && ctx.userName) || ""),
      });
      const safeName = `${awardTypeLabel(x.type)}單據_${String(x.subjectName || "").trim()}_${String(x.atText || "").replace(/[^\d]/g, "")}`;
      await renderDutyPdf(html, `${safeName}.pdf`);
    } catch (e) {
      console.warn("export award pdf failed", e);
      toast("產生單據失敗，請稍後再試", true);
    }
  }

  /* 通知獎懲對象（單據覆核通過、生效後才通知） */
  async function notifyAwardSubject(ctx, x) {
    const cid = ctx && ctx.communityId;
    const toUid = String((x && x.subjectId) || "");
    if (!cid || !toUid) return;
    const typeLabel = awardTypeLabel(x.type);
    const amtText = Number(x.amount) > 0 ? `（${fmtAmount(x.amount)}）` : "";
    const nowMs = Date.now();
    const doc = {
      community: cid,
      audience: "user",
      toUid,
      type: "system",
      module: "勤務獎懲",
      title: `勤務${typeLabel}通知`,
      body: `您有一筆${typeLabel}紀錄：${x.level || "—"}${amtText}｜事由：${x.reason || "—"}｜日期：${x.atText || "—"}`,
      senderName: String((ctx && ctx.userName) || ""),
      refId: String((x && x.id) || ""),
      createdAt: serverTs(),
      createdAtMs: nowMs,
    };
    try {
      await communityNotificationsCol(cid).add(doc);
      await dutyAwardsCol(cid).doc(String(x.id)).update({ notifiedAt: serverTs(), notifiedAtMs: nowMs });
    } catch (e) {
      console.warn("notify award subject failed", e);
    }
  }

  /* 覆核通過：單據生效並通知獎懲對象（僅系統管理員） */
  async function approveDutyAward(ctx, st, id) {
    const x = (st.dutyAwards || []).find((a) => String(a.id) === String(id));
    if (!x) { toast("找不到此獎懲單", true); return; }
    if (String(x.reviewStatus) === "approved") { toast("此單據已覆核通過"); return; }
    if (!canReviewAward(ctx)) { toast("您沒有覆核權限", true); return; }
    const cid = ctx && ctx.communityId;
    if (!cid) { toast("缺少社區資訊", true); return; }
    const okGo = await confirmDutyModal(
      `確定覆核通過「${x.subjectName}」的${awardTypeLabel(x.type)}單？覆核通過後單據立即生效，並通知獎懲對象。`,
      { title: "覆核通過", okText: "覆核通過" });
    if (!okGo) return;
    try {
      await dutyAwardsCol(cid).doc(String(id)).update({
        reviewStatus: "approved",
        reviewedBy: String(ctx.userName || ""),
        reviewedById: String(ctx.uid || ""),
        reviewedAt: serverTs(),
        reviewedAtMs: Date.now(),
        updatedAt: serverTs(),
      });
      await notifyAwardSubject(ctx, x);
      toast("已覆核通過，單據生效並已通知對象");
    } catch (e) {
      console.warn("approve award failed", e);
      toast("覆核失敗，請稍後再試", true);
    }
  }

  function openAwardModal(ctx, st) {
    const staff = (st && Array.isArray(st.dutyStaff)) ? st.dutyStaff : [];
    if (!staff.length) { toast("尚無勤務人員，無法開單", true); return; }
    const opts = staff.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}（${esc(s.category)}${s.title ? "・" + esc(s.title) : ""}）</option>`).join("");
    const m = openDutyModal(`
      <div class="wc-modalhd"><h3>新增獎懲單</h3></div>
      <div class="wc-modalbd">
        <div class="wc-field"><label for="wdAwardSubject">對象</label><select id="wdAwardSubject">${opts}</select></div>
        <div class="wc-field"><label for="wdAwardAt">日期時間</label><input id="wdAwardAt" type="datetime-local" value="${esc(localInputValue(Date.now()))}" /></div>
        <div class="wc-field"><label for="wdAwardType">方式</label><select id="wdAwardType"><option value="reward">獎勵</option><option value="punish">懲罰</option></select></div>
        <div class="wc-field"><label for="wdAwardLevel">等級</label><select id="wdAwardLevel"></select></div>
        <div class="wc-field" id="wdAwardAmountWrap" style="display:none"><label for="wdAwardAmount">金額</label><input id="wdAwardAmount" type="number" min="0" step="1" inputmode="numeric" placeholder="請輸入金額" /></div>
        <div class="wc-field"><label for="wdAwardReason">事由</label><select id="wdAwardReason"></select></div>
        <div class="wc-field"><label for="wdAwardNote">說明</label><textarea id="wdAwardNote" placeholder="補充說明（選填）"></textarea></div>
        <div class="wc-field"><label for="wdAwardReviewer">覆核</label><select id="wdAwardReviewer">${AWARD_REVIEWERS.map((r) => `<option value="${esc(r.name)}">${esc(r.name)}（${esc(r.title)}）</option>`).join("")}</select></div>
        <p style="margin:-2px 0 0;font-size:12.5px;line-height:1.6;color:var(--wc-muted);">覆核通過後本單據才生效，屆時才會通知獎懲對象。</p>
      </div>
      <div class="wc-modalfoot">
        <button class="wc-btn ghost" type="button" data-award-cancel="1">取消</button>
        <button class="wc-btn primary" type="button" data-award-ok="1">開立單據</button>
      </div>`);
    m.card.querySelector("[data-award-cancel]").onclick = m.close;
    const subjectEl = m.card.querySelector("#wdAwardSubject");
    const atEl = m.card.querySelector("#wdAwardAt");
    const typeEl = m.card.querySelector("#wdAwardType");
    const levelEl = m.card.querySelector("#wdAwardLevel");
    const amountWrap = m.card.querySelector("#wdAwardAmountWrap");
    const amountEl = m.card.querySelector("#wdAwardAmount");
    const reasonEl = m.card.querySelector("#wdAwardReason");
    const noteEl = m.card.querySelector("#wdAwardNote");
    const reviewerEl = m.card.querySelector("#wdAwardReviewer");
    const toggleAmount = () => { amountWrap.style.display = AWARD_AMOUNT_LEVELS.includes(String(levelEl.value || "")) ? "" : "none"; };
    const fillLevels = () => {
      levelEl.innerHTML = awardLevels(typeEl.value).map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
      toggleAmount();
    };
    const fillReasons = () => {
      reasonEl.innerHTML = awardReasons(typeEl.value).map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
    };
    typeEl.onchange = () => { fillLevels(); fillReasons(); };
    levelEl.onchange = toggleAmount;
    fillLevels();
    fillReasons();
    const ok = m.card.querySelector("[data-award-ok]");
    ok.onclick = async () => {
      const subjectId = String(subjectEl.value || "").trim();
      const s = staff.find((x) => String(x.id) === subjectId);
      if (!s) { toast("請選擇對象", true); return; }
      const atMs = atEl.value ? new Date(atEl.value).getTime() : 0;
      if (!atMs || isNaN(atMs)) { toast("請選擇日期時間", true); return; }
      const cid = ctx && ctx.communityId;
      if (!cid) { toast("缺少社區資訊", true); return; }
      const type = String(typeEl.value || "reward");
      const level = String(levelEl.value || "");
      const reason = String(reasonEl.value || "").trim();
      if (!reason) { toast("請選擇事由", true); return; }
      const isAmount = AWARD_AMOUNT_LEVELS.includes(level);
      let amount = 0;
      if (isAmount) {
        amount = Number(amountEl.value);
        if (!Number.isFinite(amount) || amount <= 0) { toast("請輸入正確的金額", true); return; }
      }
      const note = String(noteEl.value || "").trim();
      ok.disabled = true;
      ok.textContent = "開立中…";
      try {
        const payload = {
          type,
          level,
          subjectId,
          subjectName: s.name,
          subjectCategory: s.category,
          subjectTitle: s.title || "",
          atMs,
          atText: fmtMsDateTime(atMs),
          reason,
          note,
          communityId: cid,
          createdBy: String(ctx.userName || ""),
          createdById: String(ctx.uid || ""),
          reviewStatus: "pending",
          reviewerName: String((reviewerEl && reviewerEl.value) || defaultAwardReviewer().name || ""),
          createdAt: serverTs(),
          updatedAt: serverTs(),
        };
        if (isAmount) payload.amount = amount;
        await dutyAwardsCol(cid).add(payload);
        m.close();
        toast(`已開立${awardTypeLabel(type)}單，待覆核通過後生效`);
      } catch (e) {
        console.warn("create award failed", e);
        ok.disabled = false;
        ok.textContent = "開立單據";
        toast("開立失敗，請稍後再試", true);
      }
    };
    setTimeout(() => { try { subjectEl.focus(); } catch {} }, 60);
  }

  function awardRowHtml(x, canIssue, canReview) {
    const isPunish = x.type === "punish";
    const amt = Number(x.amount) > 0 ? `（${fmtAmount(x.amount)}）` : "";
    const pending = String(x.reviewStatus) !== "approved";
    const statusTag = pending
      ? `<span class="wc-tag pending">待覆核</span>`
      : `<span class="wc-tag done">已覆核・生效</span>`;
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(x.subjectName || "—")}${x.subjectCategory ? ` <span style="font-size:13px;font-weight:800;color:var(--wc-muted);">（${esc(x.subjectCategory)}）</span>` : ""}</div>
          <span class="wc-tag${isPunish ? "" : " done"}">${esc(awardTypeLabel(x.type))}・${esc(x.level || "—")}${esc(amt)}</span>
        </div>
        <div class="note" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">${statusTag}<span style="font-size:12.5px;font-weight:800;color:var(--wc-muted);">覆核：${esc(x.reviewerName || "—")}${x.reviewedBy ? "（" + esc(x.reviewedBy) + "）" : ""}</span></div>
        ${x.reason ? `<div class="note">事由：${esc(x.reason)}</div>` : ""}
        ${x.note ? `<div class="note">說明：${esc(x.note)}</div>` : ""}
        <div class="time">${esc(x.atText || "—")}${x.createdBy ? "　開立：" + esc(x.createdBy) : ""}</div>
        <div class="wc-act-ops">
          ${canReview && pending ? `<button type="button" class="wc-btn-sm primary" data-award-review="${esc(x.id)}">覆核</button>` : ""}
          ${pending ? "" : `<button type="button" class="wc-btn-sm" data-award-pdf="${esc(x.id)}">產生單據</button>`}
          ${canIssue ? `<button type="button" class="wc-btn-sm danger" data-award-del="${esc(x.id)}">刪除</button>` : ""}
        </div>
      </div>`;
  }

  function renderDutyAwardPane(pane, ctx, st) {
    const canIssue = canIssueAward(ctx);
    const canReview = canReviewAward(ctx);
    if (!st.dutyAwardsLoaded) { pane.innerHTML = `<section class="wc-card"><div class="wc-empty">載入中…</div></section>`; return; }
    /* 獎懲對象僅能看到已覆核（生效）的單據；開單者／覆核者可見全部 */
    const list = (st.dutyAwards || []).filter((x) => {
      if (canIssue || canReview) return true;
      return String(x.subjectId) === String(ctx.uid) && String(x.reviewStatus) === "approved";
    });
    pane.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div><h2>獎懲紀錄</h2><p>${canIssue ? `共 ${list.length} 筆` : "僅顯示與您相關的紀錄"}</p></div>
          ${canIssue ? `<button class="wc-btn-sm" type="button" id="wdAwardAdd">＋ 開單</button>` : ""}
        </div>
        ${list.length
          ? `<div class="wc-list">${list.map((x) => awardRowHtml(x, canIssue, canReview)).join("")}</div>`
          : `<div class="wc-empty">尚無獎懲紀錄。${canIssue ? "<br />點擊右上角「＋ 開單」新增。" : ""}</div>`}
      </section>`;
    const addBtn = pane.querySelector("#wdAwardAdd");
    if (addBtn) addBtn.onclick = () => openAwardModal(ctx, st);
    pane.querySelectorAll("[data-award-review]").forEach((b) => {
      b.onclick = () => approveDutyAward(ctx, st, b.getAttribute("data-award-review"));
    });
    pane.querySelectorAll("[data-award-pdf]").forEach((b) => {
      b.onclick = () => exportAwardPdf(ctx, st, b.getAttribute("data-award-pdf"));
    });
    pane.querySelectorAll("[data-award-del]").forEach((b) => {
      b.onclick = async () => {
        const okDel = await confirmDutyModal("確定要刪除此獎懲單嗎？刪除後無法復原。", { title: "刪除獎懲單", okText: "刪除" });
        if (!okDel) return;
        const id = b.getAttribute("data-award-del");
        try {
          await dutyAwardsCol(ctx.communityId).doc(String(id)).delete();
          toast("已刪除獎懲單");
        } catch (e) {
          console.warn("delete award failed", e);
          toast("刪除失敗，請稍後再試", true);
        }
      };
    });
  }

  /* ---- tab 整合 ---- */
  function switchDutySub(ctx, st, sub) {
    clearSubs(st.dutySchedSubs);
    clearSubs(st.dutyPunchSubs);
    clearSubs(st.dutyAwardSubs);
    st.dutySub = sub;
    if (sub === "schedule") setupDutySchedule(ctx, st, st.dutyRerender);
    else if (sub === "punch") setupDutyPunch(ctx, st, st.dutyRerender);
    else if (sub === "award") setupDutyAward(ctx, st, st.dutyRerender);
    else if (sub === "accounts") loadDutyStaff(ctx.communityId, st, st.dutyRerender);
    if (typeof st.dutyRerender === "function") st.dutyRerender();
  }
  function dutySubKey(v) {
    return ["schedule", "punch", "award", "accounts", "settings"].includes(v) ? v : "schedule";
  }
  function renderDutyTab(root, ctx, st) {
    const allSubs = [
      { key: "schedule", label: "班表" },
      { key: "punch", label: "打卡" },
      { key: "award", label: "獎懲" },
      { key: "accounts", label: "帳號" },
      { key: "settings", label: "設定" },
    ];
    const subs = allSubs.filter((s) => isPermEnabled("duty." + s.key));
    let sub = dutySubKey(st.dutySub);
    if (!subs.some((s) => s.key === sub)) sub = subs.length ? subs[0].key : "";
    st.dutySub = sub;
    const tabBtn = (k, label) => `<button class="wc-subtab" type="button" role="tab" data-wd-dutysub="${k}"${sub === k ? ' aria-current="page"' : ""}>${label}</button>`;
    root.innerHTML = `
      <div class="wc-subtabs wc-subtabs-fixed" role="tablist" aria-label="勤務子分頁">
        ${subs.map((s) => tabBtn(s.key, s.label)).join("")}
      </div>
      <div id="wdDutyPane" class="wc-dutypane"></div>`;
    root.querySelectorAll("[data-wd-dutysub]").forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute("data-wd-dutysub");
        if (k === st.dutySub) return;
        switchDutySub(ctx, st, k);
      };
    });
    const pane = root.querySelector("#wdDutyPane");
    if (!pane) return;
    if (!subs.length) {
      pane.innerHTML = `<section class="wc-card"><div class="wc-empty">此分類未開放任何子分頁，請聯絡社區管理員。</div></section>`;
      return;
    }
    if (sub === "schedule") renderDutySchedulePane(pane, ctx, st);
    else if (sub === "punch") renderDutyPunchPane(pane, ctx, st);
    else if (sub === "award") renderDutyAwardPane(pane, ctx, st);
    else if (sub === "accounts") renderDutyAccountsPane(pane, ctx, st);
    else renderDutySettingsPane(pane, ctx, st);
  }
  function subscribeDutyTab(root, ctx, st, rerender) {
    st.dutySub = dutySubKey(st.dutySub);
    st.dutyRerender = rerender;
    st.dutyStaff = st.dutyStaff || [];
    st.dutySchedSubs = [];
    st.dutyPunchSubs = [];
    st.dutyAwardSubs = [];
    track(() => { clearSubs(st.dutySchedSubs); clearSubs(st.dutyPunchSubs); clearSubs(st.dutyAwardSubs); });
    subscribeDutySettings(ctx.communityId, (d) => { st.dutySettings = mergedDuty(d); if (typeof rerender === "function") rerender(); });
    loadDutyStaff(ctx.communityId, st, rerender);
    if (st.dutySub === "schedule" && isPermEnabled("duty.schedule")) setupDutySchedule(ctx, st, rerender);
    else if (st.dutySub === "punch" && isPermEnabled("duty.punch")) setupDutyPunch(ctx, st, rerender);
    else if (st.dutySub === "award" && isPermEnabled("duty.award")) setupDutyAward(ctx, st, rerender);
  }

  /* ==================================================================== */
  /* 日誌（保全物業每日填寫的工作內容）                                     */
  /* ==================================================================== */
  /* 將日期限制在今日（含）以前 */
  function clampLogKey(key) {
    const tk = todayKey();
    const v = String(key || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return tk;
    return v > tk ? tk : v;
  }
  /* 日誌清單：以月為單位顯示（日期新到舊） */
  function logMonthOf(st) {
    const v = String((st && st.logMonth) || "").trim();
    return /^\d{4}-\d{2}$/.test(v) ? v : monthKeyOf(new Date());
  }

  function shiftLogMonth(st, delta) {
    const tk = todayKey().slice(0, 7);
    const mk = shiftMonthKey(logMonthOf(st), delta);
    st.logMonth = mk > tk ? tk : mk;
    const btn = st.els && st.els.logMonthBtn;
    if (btn) btn.textContent = st.logMonth;
    const nx = st.els && st.els.logNext;
    if (nx) nx.disabled = st.logMonth >= tk;
    renderLogList(st);
  }

  function logRowHtml(x) {
    const o = x || {};
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(fmtDateKey(o.workDate))}</div>
          ${o.shift ? `<span class="wc-tag">${esc(String(o.shift))}</span>` : ""}
        </div>
        ${o.content ? `<div class="note">${esc(o.content)}</div>` : ""}
        ${o.issue ? `<div class="note">異常／待處理：${esc(o.issue)}</div>` : ""}
        ${o.note ? `<div class="note">備註：${esc(o.note)}</div>` : ""}
        <div class="wc-act-ops">
          <button type="button" class="wc-btn-sm" data-log-edit="${esc(o.workDate)}">編輯</button>
        </div>
      </div>`;
  }

  function renderLogList(st) {
    const el = st.els && st.els.logList;
    if (!el) return;
    const mk = logMonthOf(st);
    const list = (Array.isArray(st.logList) ? st.logList : [])
      .filter((x) => String((x && x.workDate) || "").slice(0, 7) === mk);
    el.innerHTML = list.length
      ? `<div class="wc-list">${list.map(logRowHtml).join("")}</div>`
      : `<div class="wc-empty">本月尚無日誌紀錄，按「新增日誌」開始填寫。</div>`;
  }

  /* 逐筆清單欄位：輸入框 + 新增鈕，每筆可編輯／刪除；回傳取得目前清單的函式 */
  function bindItemsField(wrap, ids, initial, emptyText) {
    const items = (Array.isArray(initial) ? initial : [])
      .map((t) => String(t || "").trim()).filter(Boolean);
    let editingIdx = -1;
    const list = wrap.querySelector(`#${ids.list}`);
    const input = wrap.querySelector(`#${ids.input}`);
    const add = wrap.querySelector(`#${ids.add}`);
    const render = () => {
      if (!list) return;
      list.innerHTML = items.length
        ? `<div class="wc-list">${items.map((t, i) => `
            <div class="wc-item">
              <div class="row1"><div class="loc" style="font-size:15px;font-weight:700;">${i + 1}. ${esc(t)}</div></div>
              <div class="wc-act-ops">
                <button type="button" class="wc-btn-sm" data-item-edit="${i}">編輯</button>
                <button type="button" class="wc-btn-sm danger" data-item-del="${i}">刪除</button>
              </div>
            </div>`).join("")}</div>`
        : `<div class="wc-empty">${esc(emptyText || "尚未新增項目。")}</div>`;
      if (add) add.textContent = editingIdx >= 0 ? "更新" : "新增";
    };
    const commit = () => {
      if (!input) return;
      const t = String(input.value || "").trim();
      if (!t) { toast("請先輸入內容", true); return; }
      if (editingIdx >= 0) items[editingIdx] = t;
      else items.push(t);
      editingIdx = -1;
      input.value = "";
      render();
      input.focus();
    };
    if (add) add.onclick = commit;
    if (input) input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
    if (list) {
      list.onclick = (e) => {
        const ed = e.target.closest("[data-item-edit]");
        if (ed) {
          const i = Number(ed.getAttribute("data-item-edit"));
          if (Number.isFinite(i) && items[i] != null) {
            editingIdx = i;
            if (input) { input.value = items[i]; input.focus(); }
            render();
          }
          return;
        }
        const dl = e.target.closest("[data-item-del]");
        if (dl) {
          const i = Number(dl.getAttribute("data-item-del"));
          if (Number.isFinite(i) && items[i] != null) {
            items.splice(i, 1);
            if (editingIdx === i) { editingIdx = -1; if (input) input.value = ""; }
            else if (editingIdx > i) editingIdx -= 1;
            render();
          }
        }
      };
    }
    render();
    return { get: () => items.slice() };
  }

  /* 新增／編輯日誌：以彈跳視窗填寫內容 */
  function openLogEditor(ctx, st, opts) {
    const o = opts || {};
    const cur = o.entry || null;
    let key = clampLogKey((cur && cur.workDate) || o.date || todayKey());
    const wrap = document.createElement("div");
    wrap.className = "wc-datewrap";
    wrap.innerHTML = `
      <div class="wc-actcard wc-actcard--dock">
        <div class="wc-actcardhd">
          <div class="t">${cur ? "編輯日誌" : "新增日誌"}</div>
          <button type="button" class="wc-applyclose" data-log-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-actcardbd">
          <div class="wc-field">
            <label>日期</label>
            ${cur
              ? `<div class="wc-datebar"><span class="wc-date-view is-static">${esc(fmtDateKey(key))}</span></div>`
              : `<div class="wc-datebar">
                  <button type="button" class="wc-date-arrow" id="wdLogMPrev" aria-label="前一日">‹</button>
                  <button type="button" class="wc-date-view" id="wdLogMDateBtn" aria-label="選擇日期">${esc(fmtDateKey(key))}</button>
                  <button type="button" class="wc-date-arrow" id="wdLogMNext" aria-label="後一日"${key >= todayKey() ? " hidden" : ""}>›</button>
                </div>`}
          </div>
          <div class="wc-field">
            <label>工作內容</label>
            <div id="wdLogMContentList"></div>
            <div style="display:flex;gap:8px;">
              <input type="text" id="wdLogMContentInput" placeholder="請輸入工作內容" style="flex:1 1 auto;" />
              <button type="button" class="wc-btn-sm" id="wdLogMContentAdd" style="margin-top:0;">新增</button>
            </div>
          </div>
          <div class="wc-field">
            <label>異常／待處理事項</label>
            <div id="wdLogMIssueList"></div>
            <div style="display:flex;gap:8px;">
              <input type="text" id="wdLogMIssueInput" placeholder="請輸入異常／待處理事項" style="flex:1 1 auto;" />
              <button type="button" class="wc-btn-sm" id="wdLogMIssueAdd" style="margin-top:0;">新增</button>
            </div>
          </div>
          <div class="wc-field"><label>備註</label><textarea id="wdLogMNote" placeholder="其他說明">${esc(String((cur && cur.note) || ""))}</textarea></div>
          <div class="wc-actcardft">
            <button class="wc-btn primary" type="button" id="wdLogMSave">${cur ? "更新日誌" : "儲存日誌"}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const cbtn = wrap.querySelector("[data-log-close]");
    if (cbtn) cbtn.onclick = close;

    const splitLines = (v) => String(v || "").split("\n").map((t) => t.trim()).filter(Boolean);
    const contentField = bindItemsField(wrap,
      { list: "wdLogMContentList", input: "wdLogMContentInput", add: "wdLogMContentAdd" },
      splitLines(cur && cur.content), "尚未新增工作內容。");
    const issueField = bindItemsField(wrap,
      { list: "wdLogMIssueList", input: "wdLogMIssueInput", add: "wdLogMIssueAdd" },
      splitLines(cur && cur.issue), "尚未新增異常／待處理事項。");

    const paintDate = () => {
      const btn = wrap.querySelector("#wdLogMDateBtn");
      if (btn) btn.textContent = fmtDateKey(key);
      const nx = wrap.querySelector("#wdLogMNext");
      if (nx) nx.hidden = key >= todayKey();
    };
    const step = (delta) => {
      const k = shiftDateKey(key, delta);
      key = clampLogKey(k);
      paintDate();
    };
    const pv = wrap.querySelector("#wdLogMPrev");
    const nx = wrap.querySelector("#wdLogMNext");
    const db = wrap.querySelector("#wdLogMDateBtn");
    if (pv) pv.onclick = () => step(-1);
    if (nx) nx.onclick = () => step(1);
    if (db) db.onclick = () => {
      const marks = st.logMarks || (st.logMarks = {});
      const marksOf = (mk) => (marks[mk] instanceof Set
        ? Promise.resolve(marks[mk])
        : loadLogMarks(ctx, mk).then((set) => { marks[mk] = set; return set; }));
      openDayPicker({
        selected: key,
        marksOf,
        onlyMarked: false,
        hint: "● 已有日誌的日期以顏色標示",
        onPick: (k) => { key = clampLogKey(k); paintDate(); },
      });
    };
    const save = wrap.querySelector("#wdLogMSave");
    if (save) save.onclick = () => saveLogEntry(ctx, wrap, key, !!cur, close, { content: contentField, issue: issueField });
  }

  async function saveLogEntry(ctx, modal, key, isEdit, close, fields) {
    if (!ctx.communityId || !ctx.uid) { toast("無法儲存，請重新登入", true); return; }
    const val = (sel) => String((modal.querySelector(sel) || {}).value || "").trim();
    const content = (fields && fields.content ? fields.content.get() : []).join("\n");
    const issue = (fields && fields.issue ? fields.issue.get() : []).join("\n");
    const note = val("#wdLogMNote");
    if (!content && !issue && !note) { toast("請先填寫工作內容", true); return; }
    const btn = modal.querySelector("#wdLogMSave");
    if (btn) btn.disabled = true;
    const payload = {
      uid: ctx.uid, name: ctx.userName || "", category: ctx.category || "",
      communityId: ctx.communityId, workDate: key,
      content, issue, note,
      updatedAt: serverTs(),
    };
    if (!isEdit) payload.createdAt = serverTs();
    try {
      await dutyLogsCol(ctx.communityId).doc(`${ctx.uid}_${key}`).set(payload, { merge: true });
      close();
      toast(isEdit ? "日誌已更新" : "日誌已儲存");
    } catch (e) {
      console.error(e);
      toast("日誌儲存失敗，請稍後再試", true);
      if (btn) btn.disabled = false;
    }
  }

  /* 交接留言：張貼日期（限制在今日含以前） */
  function boardDateKey(st) { return clampLogKey((st && st.boardDate) || ""); }

  function fillBoardDate(st) {
    const els = st.els || {};
    const key = boardDateKey(st);
    if (els.boardDateBtn) els.boardDateBtn.textContent = fmtDateKey(key);
    if (els.boardNext) els.boardNext.hidden = key >= todayKey();
  }

  function setBoardDate(st, k) {
    st.boardDate = clampLogKey(k);
    fillBoardDate(st);
    renderBoardList(st);
  }

  /* 交接日期選擇：已有交接留言的日期以顏色標示 */
  function openBoardDatePicker(ctx, st) {
    const marksOf = () => Promise.resolve(new Set((st.boardList || []).map((p) => String((p && p.workDate) || ""))));
    openDayPicker({
      selected: boardDateKey(st),
      marksOf,
      onlyMarked: false,
      hint: "● 已有交接留言的日期以顏色標示",
      onPick: (k) => setBoardDate(st, k),
    });
  }

  function logSubKey(v) {
    if (v === "handover") return "handover";
    if (v === "activity") return "activity";
    return "journal";
  }

  /* ---- 交接留言板（社區共用，依日期顯示） ---- */
  /* 是否為系統管理員（可隨時編輯／刪除交接） */
  function isAdminCtx(ctx) {
    const p = (ctx && ctx.profile) || {};
    const role = String(p.role || "").trim();
    const email = String((ctx && ctx.user && ctx.user.email) || p.email || "").trim();
    if (email === "nwapp.eason@gmail.com") return true;
    return role === "admin" || role === "系統" || role === "系統管理員" || role === "系統管理者";
  }
  /* 交接可否編輯／刪除：本人張貼後 6 小時內；系統管理員不限時間 */
  function boardEntryEditable(x, st) {
    if (!x || !x.id) return false;
    if (st && st.isAdminUser) return true;
    if (String(x.uid || "") !== String((st && st.uid) || "")) return false;
    const t = msOf(x.at || x.createdAt);
    return !!t && (Date.now() - t) <= 6 * 3600 * 1000;
  }
  function boardRowHtml(p, st) {
    const x = p || {};
    const content = String(x.content || "").trim();
    const lines = Array.isArray(x.items) && x.items.length
      ? x.items.map((t) => String(t || "").trim()).filter(Boolean)
      : (content ? [content] : []);
    const canEdit = boardEntryEditable(x, st);
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(String(x.name || "").trim() || "未具名")}</div>
          ${String(x.shift || "").trim() ? `<span class="wc-tag">${esc(String(x.shift).trim())}</span>` : ""}
        </div>
        ${String(x.target || "").trim() ? `<div class="note">交接對象：${esc(String(x.target).trim())}</div>` : ""}
        ${lines.map((t) => `<div class="note">${esc(t)}</div>`).join("")}
        <div class="time">${esc(x.at ? fmtDateTime(x.at) : "")}</div>
        ${canEdit ? `<div class="wc-act-ops">
          <button type="button" class="wc-btn-sm" data-board-edit="${esc(x.id)}">編輯</button>
          <button type="button" class="wc-btn-sm danger" data-board-del="${esc(x.id)}">刪除</button>
        </div>` : ""}
      </div>`;
  }
  function renderBoardList(st) {
    const el = st.els && st.els.board;
    if (!el) return;
    const key = boardDateKey(st);
    const list = (Array.isArray(st.boardList) ? st.boardList : [])
      .filter((p) => String((p && p.workDate) || "") === key)
      .sort((a, b) => msOf(b.at) - msOf(a.at));
    if (!list.length) { el.innerHTML = `<div class="wc-empty">此日期尚無交接紀錄，按「新增交接」開始填寫。</div>`; return; }
    el.innerHTML = `<div class="wc-list">${list.map((p) => boardRowHtml(p, st)).join("")}</div>`;
  }
  /* 交接對象下拉選項：社區勤務人員，最後一項為非本社區人員的預留選項 */
  function boardTargetOptionsHtml(st) {
    const list = Array.isArray(st.dutyStaff) ? st.dutyStaff : [];
    const opts = list.map((s) => `<option value="${esc(s.name)}">${esc(s.name)}${s.category ? `（${esc(s.category)}）` : ""}</option>`).join("");
    return `${opts}<option value="__other__">其他（非本社區人員）</option>`;
  }

  /* 新增／編輯交接：以彈跳視窗填寫內容（社區共用；新增只限當天） */
  function openBoardEditor(ctx, st, opts) {
    const o = opts || {};
    const cur = o.entry || null;
    const key = clampLogKey((cur && cur.workDate) || todayKey());
    const target0 = String((cur && cur.target) || "");
    const wrap = document.createElement("div");
    wrap.className = "wc-datewrap";
    wrap.innerHTML = `
      <div class="wc-actcard wc-actcard--dock">
        <div class="wc-actcardhd">
          <div class="t">${cur ? "編輯交接" : "新增交接"}</div>
          <button type="button" class="wc-applyclose" data-board-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-actcardbd">
          <div class="wc-field">
            <label>日期</label>
            <div class="wc-datebar">
              <span class="wc-date-view is-static" aria-label="張貼日期">${esc(fmtDateKey(key))}</span>
            </div>
          </div>
          <div class="wc-field">
            <label>交接對象</label>
            <select id="wdBoardMTarget"><option value="">請選擇</option>${boardTargetOptionsHtml(st)}</select>
          </div>
          <div class="wc-field">
            <label>交接事項</label>
            <div id="wdBoardMItemList"></div>
            <div style="display:flex;gap:8px;">
              <input type="text" id="wdBoardMItemInput" placeholder="請輸入交接事項" style="flex:1 1 auto;" />
              <button type="button" class="wc-btn-sm" id="wdBoardMItemAdd" style="margin-top:0;">新增</button>
            </div>
          </div>
          <div class="wc-actcardft">
            <button class="wc-btn primary" type="button" id="wdBoardMSave">${cur ? "更新交接" : "張貼交接"}</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const cbtn = wrap.querySelector("[data-board-close]");
    if (cbtn) cbtn.onclick = close;

    /* 交接對象：載入社區人員（尚未載入時即時查詢後填入）；最後一項為非本社區人員的預留選項 */
    const tsel = wrap.querySelector("#wdBoardMTarget");
    if (tsel) {
      tsel.onchange = () => {
        if (tsel.value !== "__other__") { tsel.dataset.custom = ""; return; }
        const nm = String(window.prompt("請輸入交接人姓名（非本社區人員）", String(tsel.dataset.custom || "")) || "").trim();
        if (nm) tsel.dataset.custom = nm;
        else if (!tsel.dataset.custom) tsel.value = "";
      };
      const fillTargets = () => {
        tsel.innerHTML = `<option value="">請選擇</option>${boardTargetOptionsHtml(st)}`;
        tsel.dataset.custom = "";
        if (target0) {
          const has = Array.prototype.some.call(tsel.options, (op) => op.value === target0);
          if (has) tsel.value = target0;
          else { tsel.value = "__other__"; tsel.dataset.custom = target0; }
        }
      };
      fillTargets();
      if (!Array.isArray(st.dutyStaff) || !st.dutyStaff.length) {
        loadDutyStaff(ctx.communityId, st, () => { if (tsel.isConnected) fillTargets(); });
      }
    }

    /* 交接事項：逐筆新增，每筆可編輯／刪除 */
    const items = Array.isArray(cur && cur.items)
      ? (cur.items || []).map((t) => String(t || "").trim()).filter(Boolean)
      : String((cur && cur.content) || "").split("\n").map((t) => t.trim()).filter(Boolean);
    let editingIdx = -1;
    const itemList = wrap.querySelector("#wdBoardMItemList");
    const itemInput = wrap.querySelector("#wdBoardMItemInput");
    const itemAdd = wrap.querySelector("#wdBoardMItemAdd");
    const renderItems = () => {
      if (!itemList) return;
      itemList.innerHTML = items.length
        ? `<div class="wc-list">${items.map((t, i) => `
            <div class="wc-item">
              <div class="row1"><div class="loc" style="font-size:15px;font-weight:700;">${i + 1}. ${esc(t)}</div></div>
              <div class="wc-act-ops">
                <button type="button" class="wc-btn-sm" data-item-edit="${i}">編輯</button>
                <button type="button" class="wc-btn-sm danger" data-item-del="${i}">刪除</button>
              </div>
            </div>`).join("")}</div>`
        : `<div class="wc-empty">尚未新增交接事項。</div>`;
      if (itemAdd) itemAdd.textContent = editingIdx >= 0 ? "更新" : "新增";
    };
    const commitItem = () => {
      if (!itemInput) return;
      const t = String(itemInput.value || "").trim();
      if (!t) { toast("請輸入交接事項", true); return; }
      if (editingIdx >= 0) items[editingIdx] = t;
      else items.push(t);
      editingIdx = -1;
      itemInput.value = "";
      renderItems();
      itemInput.focus();
    };
    if (itemAdd) itemAdd.onclick = commitItem;
    if (itemInput) itemInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commitItem(); } });
    if (itemList) {
      itemList.onclick = (e) => {
        const ed = e.target.closest("[data-item-edit]");
        if (ed) {
          const i = Number(ed.getAttribute("data-item-edit"));
          if (Number.isFinite(i) && items[i] != null) {
            editingIdx = i;
            if (itemInput) { itemInput.value = items[i]; itemInput.focus(); }
            renderItems();
          }
          return;
        }
        const dl = e.target.closest("[data-item-del]");
        if (dl) {
          const i = Number(dl.getAttribute("data-item-del"));
          if (Number.isFinite(i) && items[i] != null) {
            items.splice(i, 1);
            if (editingIdx === i) { editingIdx = -1; if (itemInput) itemInput.value = ""; }
            else if (editingIdx > i) editingIdx -= 1;
            renderItems();
          }
        }
      };
    }
    renderItems();

    const save = wrap.querySelector("#wdBoardMSave");
    if (save) save.onclick = () => saveBoardEntry(ctx, st, wrap, key, cur, close, items);
  }

  async function saveBoardEntry(ctx, st, modal, key, entry, close, items) {
    if (!ctx.communityId || !ctx.uid) { toast("無法張貼，請重新登入", true); return; }
    const val = (sel) => String((modal.querySelector(sel) || {}).value || "").trim();
    let target = val("#wdBoardMTarget");
    if (target === "__other__") {
      const sel = modal.querySelector("#wdBoardMTarget");
      target = String((sel && sel.dataset && sel.dataset.custom) || "").trim();
    }
    const list = (Array.isArray(items) ? items : []).map((t) => String(t || "").trim()).filter(Boolean);
    if (!list.length) { toast("請先新增交接事項", true); return; }
    const btn = modal.querySelector("#wdBoardMSave");
    if (btn) btn.disabled = true;
    const isEdit = !!(entry && entry.id);
    const payload = {
      uid: ctx.uid, name: ctx.userName || "", category: ctx.category || "",
      communityId: ctx.communityId, workDate: isEdit ? (entry.workDate || key) : key,
      target, items: list, content: list.join("\n"),
      at: (isEdit && entry.at) ? entry.at : serverTs(), updatedAt: serverTs(),
    };
    try {
      if (isEdit) {
        await dutyBoardCol(ctx.communityId).doc(String(entry.id)).set(payload, { merge: true });
      } else {
        payload.createdAt = serverTs();
        await dutyBoardCol(ctx.communityId).add(payload);
      }
      close();
      if (st && !isEdit) setBoardDate(st, key);
      toast(isEdit ? "交接已更新" : "交接已張貼");
    } catch (e) {
      console.error(e);
      toast(isEdit ? "更新失敗，請稍後再試" : "張貼失敗，請稍後再試", true);
      if (btn) btn.disabled = false;
    }
  }

  /* 刪除交接（本人 6 小時內；系統管理員不限時間） */
  async function deleteBoardEntry(ctx, st, id, btn) {
    const x = (Array.isArray(st.boardList) ? st.boardList : []).find((p) => String((p && p.id) || "") === String(id));
    if (!x) return;
    const label = `${String(x.shift || "").trim() || "未填班別"}・${String(x.content || "").trim().slice(0, 20)}`;
    if (!window.confirm(`確定要刪除這筆交接（${label}）嗎？`)) return;
    if (btn) btn.disabled = true;
    try {
      await dutyBoardCol(ctx.communityId).doc(String(id)).delete();
      toast("交接已刪除");
    } catch (e) {
      console.error(e);
      toast("刪除失敗，請稍後再試", true);
      if (btn) btn.disabled = false;
    }
  }

  /* ---- 社區活動（月曆樣式，可新增／編輯／刪除） ---- */
  const ACTIVITY_TYPES = ["例會", "區大", "其他"];

  function actMonthOf(st) {
    const v = String((st && st.actMonth) || "").trim();
    return /^\d{4}-\d{2}$/.test(v) ? v : monthKeyOf(new Date());
  }

  function shiftActMonth(st, delta) {
    st.actMonth = shiftMonthKey(actMonthOf(st), delta);
    renderActivityPane(st);
  }

  function actCalendarHtml(st) {
    const mk = actMonthOf(st);
    const p = mk.split("-").map((x) => Number(x));
    const y = p[0], m = p[1];
    const startDow = new Date(y, m - 1, 1).getDay();
    const n = new Date(y, m, 0).getDate();
    const tk = todayKey();
    const byDay = {};
    (Array.isArray(st.actList) ? st.actList : []).forEach((a) => {
      const d = String((a && a.date) || "");
      if (d.slice(0, 7) !== mk) return;
      (byDay[d] = byDay[d] || []).push(a);
    });
    let cells = "";
    for (let i = 0; i < startDow; i++) cells += `<div class="wc-cal-cell empty"></div>`;
    for (let d = 1; d <= n; d++) {
      const k = `${y}-${pad2(m)}-${pad2(d)}`;
      const items = byDay[k] || [];
      const has = items.length > 0;
      const cls = ["wc-cal-cell", "act", has ? "has" : "", k === tk ? "today" : ""].filter(Boolean).join(" ");
      cells += `<div class="${cls}" data-act-day="${k}" role="button" tabindex="0" aria-label="${esc(fmtDateKey(k))}"><span class="d">${d}</span><span class="s">${esc(has ? String(items[0].type || "活動") : "—")}</span></div>`;
    }
    return `
      <div class="wc-cal-week">${["日", "一", "二", "三", "四", "五", "六"].map((w) => `<div>${w}</div>`).join("")}</div>
      <div class="wc-cal-grid">${cells}</div>`;
  }

  function actRowHtml(a) {
    const x = a || {};
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(fmtDateKey(x.date))}${x.time ? " " + esc(String(x.time)) : ""}</div>
          <span class="wc-tag">${esc(String(x.type || "活動"))}</span>
        </div>
        ${x.note ? `<div class="note">${esc(x.note)}</div>` : ""}
        <div class="wc-act-ops">
          <button type="button" class="wc-btn-sm" data-act-edit="${esc(x.id)}">編輯</button>
          <button type="button" class="wc-btn-sm danger" data-act-del="${esc(x.id)}">刪除</button>
        </div>
      </div>`;
  }

  function monthActList(st) {
    const mk = actMonthOf(st);
    return (Array.isArray(st.actList) ? st.actList : [])
      .filter((a) => String((a && a.date) || "").slice(0, 7) === mk)
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || msOf(a.updatedAt) - msOf(b.updatedAt));
  }

  function renderActivityPane(st) {
    const els = st.els || {};
    if (els.actMonthBtn) els.actMonthBtn.textContent = actMonthOf(st);
    if (els.actCal) els.actCal.innerHTML = actCalendarHtml(st);
    if (els.actList) {
      const list = monthActList(st);
      els.actList.innerHTML = list.length
        ? `<div class="wc-list">${list.map(actRowHtml).join("")}</div>`
        : `<div class="wc-empty">本月尚無活動，點選日期或按「新增活動」。</div>`;
    }
  }

  function openActivityEditor(ctx, opts) {
    const o = opts || {};
    const cur = o.activity || null;
    const dateVal = String((cur && cur.date) || o.date || todayKey()).slice(0, 10);
    const types = ACTIVITY_TYPES.slice();
    const curType = String((cur && cur.type) || "");
    if (curType && types.indexOf(curType) === -1) types.unshift(curType);
    const selType = curType || types[0];
    const wrap = document.createElement("div");
    wrap.className = "wc-datewrap";
    wrap.innerHTML = `
      <div class="wc-actcard">
        <div class="wc-actcardhd">
          <div class="t">${cur ? "編輯活動" : "新增活動"}</div>
          <button type="button" class="wc-applyclose" data-act-close="1" aria-label="關閉">×</button>
        </div>
        <div class="wc-actcardbd">
          <div class="wc-field"><label>日期</label><input type="date" id="wdActDate" value="${esc(dateVal)}" /></div>
          <div class="wc-field"><label>時間</label><input type="time" id="wdActTime" value="${esc((cur && cur.time) || "")}" /></div>
          <div class="wc-field"><label>類型</label><select id="wdActType">${types.map((t) => `<option value="${esc(t)}"${t === selType ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
          <div class="wc-field"><label>說明</label><textarea id="wdActNote" placeholder="例：第 3 次管理委員會例會（地點、備註…）">${esc((cur && cur.note) || "")}</textarea></div>
          <button class="wc-btn primary" type="button" id="wdActSave">${cur ? "更新活動" : "新增活動"}</button>
        </div>
      </div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const cbtn = wrap.querySelector("[data-act-close]");
    if (cbtn) cbtn.onclick = close;
    const save = wrap.querySelector("#wdActSave");
    if (save) save.onclick = () => saveActivity(ctx, cur ? String(cur.id) : "", wrap, close);
  }

  async function saveActivity(ctx, id, modal, close) {
    if (!ctx.communityId || !ctx.uid) { toast("無法儲存，請重新登入", true); return; }
    const val = (sel) => String((modal.querySelector(sel) || {}).value || "").trim();
    const date = val("#wdActDate");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast("請選擇活動日期", true); return; }
    const type = val("#wdActType") || "其他";
    const time = val("#wdActTime");
    const note = val("#wdActNote");
    const btn = modal.querySelector("#wdActSave");
    if (btn) btn.disabled = true;
    const payload = {
      communityId: ctx.communityId, uid: ctx.uid, name: ctx.userName || "",
      category: ctx.category || "", date, time, type, note, updatedAt: serverTs(),
    };
    try {
      const col = dutyActivitiesCol(ctx.communityId);
      if (id) {
        await col.doc(id).set(payload, { merge: true });
      } else {
        payload.createdAt = serverTs();
        await col.add(payload);
      }
      close();
      toast(id ? "活動已更新" : "活動已新增");
    } catch (e) {
      console.error(e);
      toast("儲存失敗，請稍後再試", true);
      if (btn) btn.disabled = false;
    }
  }

  async function deleteActivity(ctx, st, id) {
    if (!id || !ctx.communityId) return;
    const a = (Array.isArray(st.actList) ? st.actList : []).find((x) => x.id === id);
    const label = a ? `${fmtDateKey(a.date)} ${a.type || ""} ${a.note || ""}`.trim() : "此活動";
    if (!window.confirm(`確定要刪除「${label}」嗎？`)) return;
    try {
      await dutyActivitiesCol(ctx.communityId).doc(id).delete();
      toast("活動已刪除");
    } catch (e) {
      console.error(e);
      toast("刪除失敗，請稍後再試", true);
    }
  }

  function activityPaneHtml(st) {
    return `
      <section class="wc-card">
        <div class="wc-sticky">
          <div class="hd">
            <div><h2>社區活動</h2><p>例會、區大等重要日程</p></div>
            <button class="wc-btn primary wc-actadd" type="button" id="wdActAdd">新增活動</button>
          </div>
          <div class="wc-field">
            <label>月份</label>
            <div class="wc-datebar">
              <button type="button" class="wc-date-arrow" id="wdActPrev" aria-label="前一個月">‹</button>
              <button type="button" class="wc-date-view is-static" id="wdActMonth" aria-label="目前月份">${esc(actMonthOf(st))}</button>
              <button type="button" class="wc-date-arrow" id="wdActNext" aria-label="後一個月">›</button>
            </div>
          </div>
        </div>
        <div class="wc-actcal" id="wdActCal"></div>
        <div id="wdActList"></div>
      </section>`;
  }

  function journalPaneHtml(st) {
    const mk = logMonthOf(st);
    const canNext = mk < todayKey().slice(0, 7);
    return `
      <section class="wc-card">
        <div class="wc-sticky">
          <div class="hd">
            <div><h2>工作日誌</h2><p>每日工作內容紀錄・點選項目可修改</p></div>
            <button class="wc-btn primary wc-actadd" type="button" id="wdLogAdd">新增日誌</button>
          </div>
          <div class="wc-field">
            <label>月份</label>
            <div class="wc-datebar">
              <button type="button" class="wc-date-arrow" id="wdLogPrevMonth" aria-label="前一個月">‹</button>
              <button type="button" class="wc-date-view is-static" id="wdLogMonth" aria-label="目前月份">${esc(mk)}</button>
              <button type="button" class="wc-date-arrow" id="wdLogNextMonth" aria-label="後一個月"${canNext ? "" : " disabled"}>›</button>
            </div>
          </div>
        </div>
        <div id="wdLogList"></div>
      </section>`;
  }

  function boardPaneHtml(st) {
    const key = boardDateKey(st);
    return `
      <section class="wc-card">
        <div class="wc-sticky">
          <div class="hd">
            <div><h2>交接列表</h2><p>依日期顯示・社區共用</p></div>
            <button class="wc-btn primary wc-actadd" type="button" id="wdBoardAdd">新增交接</button>
          </div>
          <div class="wc-field">
            <label>日期</label>
            <div class="wc-datebar">
              <button type="button" class="wc-date-arrow" id="wdBoardPrev" aria-label="前一日">‹</button>
              <button type="button" class="wc-date-view" id="wdBoardDateBtn" aria-label="選擇日期">${esc(fmtDateKey(key))}</button>
              <button type="button" class="wc-date-arrow" id="wdBoardNext" aria-label="後一日"${key >= todayKey() ? " hidden" : ""}>›</button>
            </div>
          </div>
        </div>
        <div id="wdBoardList"></div>
      </section>`;
  }

  function renderJournalTab(root, ctx, st) {
    const sub = logSubKey(st.logSub);
    st.logSub = sub;
    st.uid = ctx.uid;
    st.isAdminUser = isAdminCtx(ctx);
    const tabBtn = (k, label) => `<button class="wc-subtab" type="button" role="tab" data-wd-logsub="${k}"${sub === k ? ' aria-current="page"' : ""}>${label}</button>`;
    const pane = sub === "handover"
      ? boardPaneHtml(st)
      : sub === "activity"
        ? activityPaneHtml(st)
        : journalPaneHtml(st);
    root.innerHTML = `
      <div class="wc-subtabs wc-subtabs-fixed" role="tablist" aria-label="日誌子分頁">
        ${tabBtn("journal", "日誌")}${tabBtn("handover", "交接")}${tabBtn("activity", "活動")}
      </div>
      ${pane}`;

    root.querySelectorAll("[data-wd-logsub]").forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute("data-wd-logsub");
        if (k === st.logSub) return;
        st.logSub = logSubKey(k);
        renderJournalTab(root, ctx, st);
      };
    });

    if (sub === "handover") {
      st.els = {
        board: root.querySelector("#wdBoardList"),
        boardAdd: root.querySelector("#wdBoardAdd"),
        boardDateBtn: root.querySelector("#wdBoardDateBtn"),
        boardPrev: root.querySelector("#wdBoardPrev"),
        boardNext: root.querySelector("#wdBoardNext"),
      };
      renderBoardList(st);
      fillBoardDate(st);
      if (st.els.boardAdd) st.els.boardAdd.onclick = () => openBoardEditor(ctx, st, {});
      if (st.els.boardDateBtn) st.els.boardDateBtn.onclick = () => openBoardDatePicker(ctx, st);
      if (st.els.boardPrev) st.els.boardPrev.onclick = () => setBoardDate(st, shiftDateKey(boardDateKey(st), -1));
      if (st.els.boardNext) st.els.boardNext.onclick = () => {
        const k = shiftDateKey(boardDateKey(st), 1);
        setBoardDate(st, k > todayKey() ? todayKey() : k);
      };
      if (st.els.board) {
        st.els.board.onclick = (e) => {
          const ed = e.target.closest("[data-board-edit]");
          if (ed) {
            const entry = (Array.isArray(st.boardList) ? st.boardList : []).find((p) => String((p && p.id) || "") === ed.getAttribute("data-board-edit"));
            if (entry) openBoardEditor(ctx, st, { entry });
            return;
          }
          const del = e.target.closest("[data-board-del]");
          if (del) deleteBoardEntry(ctx, st, del.getAttribute("data-board-del"), del);
        };
      }
      return;
    }

    if (sub === "activity") {
      st.els = {
        actMonthBtn: root.querySelector("#wdActMonth"),
        actPrev: root.querySelector("#wdActPrev"),
        actNext: root.querySelector("#wdActNext"),
        actAdd: root.querySelector("#wdActAdd"),
        actCal: root.querySelector("#wdActCal"),
        actList: root.querySelector("#wdActList"),
      };
      if (st.els.actCal) st.els.actCal.onclick = (e) => {
        const cell = e.target.closest("[data-act-day]");
        if (!cell) return;
        openActivityEditor(ctx, { date: cell.getAttribute("data-act-day") });
      };
      if (st.els.actList) st.els.actList.onclick = (e) => {
        const ed = e.target.closest("[data-act-edit]");
        if (ed) {
          const a = (Array.isArray(st.actList) ? st.actList : []).find((x) => x.id === ed.getAttribute("data-act-edit"));
          if (a) openActivityEditor(ctx, { activity: a });
          return;
        }
        const del = e.target.closest("[data-act-del]");
        if (del) deleteActivity(ctx, st, del.getAttribute("data-act-del"));
      };
      if (st.els.actPrev) st.els.actPrev.onclick = () => shiftActMonth(st, -1);
      if (st.els.actNext) st.els.actNext.onclick = () => shiftActMonth(st, 1);
      if (st.els.actAdd) st.els.actAdd.onclick = () => {
        const mk = actMonthOf(st);
        openActivityEditor(ctx, { date: mk === todayKey().slice(0, 7) ? todayKey() : `${mk}-01` });
      };
      renderActivityPane(st);
      return;
    }

    st.els = {
      logList: root.querySelector("#wdLogList"),
      logAdd: root.querySelector("#wdLogAdd"),
      logMonthBtn: root.querySelector("#wdLogMonth"),
      logPrev: root.querySelector("#wdLogPrevMonth"),
      logNext: root.querySelector("#wdLogNextMonth"),
    };
    renderLogList(st);
    if (st.els.logAdd) st.els.logAdd.onclick = () => {
      const mk = logMonthOf(st);
      openLogEditor(ctx, st, { date: mk === todayKey().slice(0, 7) ? todayKey() : `${mk}-01` });
    };
    if (st.els.logPrev) st.els.logPrev.onclick = () => shiftLogMonth(st, -1);
    if (st.els.logNext) st.els.logNext.onclick = () => shiftLogMonth(st, 1);
    if (st.els.logList) {
      st.els.logList.onclick = (e) => {
        const ed = e.target.closest("[data-log-edit]");
        if (!ed) return;
        const key = ed.getAttribute("data-log-edit");
        const entry = (Array.isArray(st.logList) ? st.logList : []).find((x) => String((x && x.workDate) || "") === key);
        if (entry) openLogEditor(ctx, st, { entry });
      };
    }
  }

  function subscribeJournalTab(root, ctx, st, rerender) {
    st.uid = ctx.uid;
    st.isAdminUser = isAdminCtx(ctx);
    st.boardDate = boardDateKey(st);
    if (!Array.isArray(st.boardList)) st.boardList = [];
    if (!Array.isArray(st.logList)) st.logList = [];
    if (!/^\d{4}-\d{2}$/.test(String(st.logMonth || ""))) st.logMonth = monthKeyOf(new Date());
    if (!/^\d{4}-\d{2}$/.test(String(st.actMonth || ""))) st.actMonth = monthKeyOf(new Date());
    if (!Array.isArray(st.actList)) st.actList = [];
    subscribeDutySettings(ctx.communityId, (d) => { st.duty = mergedDuty(d); });
    if (!ctx.communityId || !ctx.uid) return;
    /* 今日班別（作為新增日誌／交接的班別預設值） */
    const tk = todayKey();
    track(schedulesCol(ctx.communityId).doc(tk).onSnapshot((doc) => {
      const d = doc && doc.exists ? (doc.data() || {}) : {};
      st.todayShift = String((d.shifts || {})[ctx.uid] || "");
    }, (err) => { console.warn("duty log schedule listen failed", err); }));
    /* 交接留言板（社區共用，依日期顯示） */
    track(dutyBoardCol(ctx.communityId).limit(300).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => { const x = d.data() || {}; if (x.content) list.push(Object.assign({ id: d.id }, x)); });
      list.sort((a, b) => {
        const da = String(a.workDate || ""), db = String(b.workDate || "");
        if (da !== db) return db.localeCompare(da);
        return msOf(b.at) - msOf(a.at);
      });
      st.boardList = list;
      renderBoardList(st);
    }, (err) => { console.warn("duty board listen failed", err); st.boardList = []; renderBoardList(st); }));
    /* 社區活動（月曆樣式，可新增／編輯／刪除） */
    track(dutyActivitiesCol(ctx.communityId).limit(500).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => { list.push(Object.assign({ id: d.id }, d.data() || {})); });
      st.actList = list;
      renderActivityPane(st);
    }, (err) => { console.warn("duty activities listen failed", err); st.actList = []; renderActivityPane(st); }));
    /* 本人的工作日誌（工作列表，日期新到舊） */
    track(dutyLogsCol(ctx.communityId).where("uid", "==", ctx.uid).limit(300).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => { list.push(d.data() || {}); });
      list.sort((a, b) => {
        const da = String(a.workDate || ""), db = String(b.workDate || "");
        if (da !== db) return db.localeCompare(da);
        return msOf(b.updatedAt) - msOf(a.updatedAt);
      });
      st.logList = list;
      renderLogList(st);
    }, (err) => { console.warn("duty log list listen failed", err); st.logList = []; renderLogList(st); }));
  }

  /* ==================================================================== */
  /* exports                                                              */
  /* ==================================================================== */
  const tabs = {
    punch: makeTab({ render: renderPunchTab, subscribe: subscribePunchTab }),
    leave: makeTab({ render: renderLeaveTab, subscribe: subscribeLeaveTab }),
    record: makeTab({ render: renderRecordTab, subscribe: subscribeRecordTab }),
    duty: makeTab({ render: renderDutyTab, subscribe: subscribeDutyTab }),
    journal: makeTab({ render: renderJournalTab, subscribe: subscribeJournalTab }),
    course: courseTab,
  };

  /* 課程頁籤：委由課程模組（js/course.js）渲染 */
  function courseTab(ctx) {
    return {
      html: `<div class="wc-empty">載入中…</div>`,
      bind(el) {
        try { teardown(); } catch (e) { /* 忽略 */ }
        if (window.NwCourse && typeof window.NwCourse.renderWorkerTab === "function") {
          window.NwCourse.renderWorkerTab(ctx, el);
        } else {
          el.innerHTML = `<section class="wc-card"><div class="wc-empty">課程模組載入失敗，請重新整理。</div></section>`;
        }
      },
    };
  }

  window.NwWorkerDuty = {
    tabs,
    teardown,
    bindCommunitySwitch,
    bindFuncSheet,
    applyFuncSheetVisibility,
    scheduleCardHtml,
    bindScheduleCard,
    openApplyModal,
    utils: { esc, pad2, dateKey: dateKeyOf, todayKey, monthKeyOf, monthRange, daysInMonth, weekdayZh, fmtDateKey, fmtTime, fmtDateTime, msOf, mergedDuty, shiftWindow, evalAttendance, isHandoverRole, STATUS_LABEL },
    DEFAULT_DUTY,
    ROLE_META,
  };

  /* ==================================================================== */
  /* 個人資料 / header / 彈窗                                              */
  /* ==================================================================== */
  function isAllowedWorker(profile, user) {
    const role = String((profile && profile.role) || "").trim();
    const cat = String((profile && profile.category) || "").trim();
    if (role === "住戶" || role === "resident" || role === "停用") return false;
    if (role === "工作" || role === "worker" || role === "清潔" || role === "清潔人員" || role === "幹部") return true;
    if (WORK_CATEGORIES.includes(cat)) return true;
    if (role === "系統" || role === "系統管理員" || role === "系統管理者" || role === "admin") return true;
    return !!(user && user.email === "nwapp.eason@gmail.com");
  }

  /* 系統管理員：不受「分頁顯示與權限」設定限制，一律顯示全部分頁與子分頁 */
  function isSystemAdmin(profile, user) {
    const role = String((profile && profile.role) || "").trim();
    if (role === "系統" || role === "系統管理員" || role === "系統管理者" || role === "admin") return true;
    const email = String((user && user.email) || "").trim().toLowerCase();
    return email === "nwapp.eason@gmail.com";
  }

  async function loadProfile(user) {
    let data = {};
    try {
      const snap = await db.collection("users").doc(String(user.uid)).get();
      if (snap && snap.exists) data = snap.data() || {};
      if (!Object.keys(data).length && user.email) {
        const q = await db.collection("users").where("email", "==", String(user.email).trim()).limit(1).get();
        if (q.size) data = q.docs[0].data() || {};
      }
    } catch (e) {
      console.warn("load user profile failed", e);
    }
    return data;
  }

  function displayName(profile, user) {
    return String((profile && (profile.displayName || profile.name || profile.fullName)) || (user && user.displayName) || (user && user.email) || "").trim();
  }

  async function resolveCommunityName(profile, cid) {
    const names = Array.isArray(profile && profile.communityNames) ? profile.communityNames : [];
    const ids = Array.isArray(profile && profile.communityIds) ? profile.communityIds : [];
    const key = String(cid || "").trim();
    let name = "";
    const idx = ids.map((x) => String(x || "").trim()).indexOf(key);
    if (idx >= 0 && names[idx]) name = String(names[idx]);
    if (!name && profile && profile.communityName) name = String(profile.communityName);
    if (!name && key && key !== "default") {
      try {
        const snap = await db.collection("communities").doc(key).get();
        if (snap && snap.exists) name = String((snap.data() || {}).name || "").trim();
      } catch (e) { console.warn("resolve community name failed", e); }
      if (!name) {
        try {
          const q = await db.collection("communities").where("username", "==", key).limit(1).get();
          if (q && q.size) name = String((q.docs[0].data() || {}).name || "").trim();
        } catch (e) { console.warn("resolve community name by username failed", e); }
      }
    }
    return name;
  }

  /* ==================================================================== */
  /* 社區切換（服務多個社區的帳號）                                        */
  /* ==================================================================== */
  function servedCommunities(profile) {
    const src = profile || {};
    const ids = Array.isArray(src.communityIds) ? src.communityIds : [];
    const codes = Array.isArray(src.communityCodes) ? src.communityCodes : [];
    const names = Array.isArray(src.communityNames) ? src.communityNames : [];
    const out = [];
    const seen = new Set();
    const add = (key, id, name) => {
      const k = String(key || id || "").trim();
      if (!k) return;
      const low = k.toLowerCase();
      if (seen.has(low)) return;
      seen.add(low);
      out.push({ key: k, id: String(id || "").trim(), name: String(name || "").trim() });
    };
    const n = Math.max(ids.length, codes.length, names.length);
    for (let i = 0; i < n; i++) add(codes[i] || ids[i], ids[i], names[i]);
    if (!out.length) add(src.community || src.communityCode || src.communityId || "", src.communityId || "", src.communityName || "");
    return out;
  }

  function ensureSwitchStyles() {
    if (document.getElementById("nwCommunitySwitchStyle")) return;
    const st = document.createElement("style");
    st.id = "nwCommunitySwitchStyle";
    st.textContent = `
.wc-brand .sub.clickable{cursor:pointer;}
.wc-brand .sub.clickable::after{content:"▾";margin-left:4px;font-size:11px;line-height:1;opacity:.85;}
.nw-switch-loading{padding:20px 4px;text-align:center;font-size:15px;font-weight:800;color:#6b7280;}`;
    document.head.appendChild(st);
  }

  function ensureSwitchModal() {
    let modal = document.getElementById("communityPickerModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "communityPickerModal";
    modal.className = "modal modal-community-picker";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-backdrop" data-modal-close="1"></div>
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="communityPickerTitle">
        <div class="modal-hd">
          <h3 class="modal-title" id="communityPickerTitle">切換社區</h3>
          <button class="modal-close" type="button" data-modal-close="1" aria-label="關閉">×</button>
        </div>
        <div class="modal-body">
          <div class="community-picker-filters" id="communityPickerFilters" aria-label="社區區域篩選"></div>
          <div class="community-picker-list" id="communityPickerList"></div>
        </div>
        <div class="modal-ft">
          <button class="intercom-btn ghost community-picker-close" type="button" data-modal-close="1">關閉</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    return modal;
  }

  function openAiServiceOverlay(key) {
    const code = String(key || "").trim();
    if (!code) return;
    const url = `ai-service.html?c=${encodeURIComponent(code)}`;
    let ov = document.getElementById("aiServiceOverlay");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "aiServiceOverlay";
      ov.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:#000;display:none;";
      ov.innerHTML =
        '<iframe id="aiServiceFrame" style="position:absolute;inset:0;width:100%;height:100%;border:0;background:#000;" allow="microphone;autoplay;camera"></iframe>' +
        '<button type="button" id="aiServiceClose" aria-label="關閉" style="position:absolute;top:12px;right:12px;width:40px;height:40px;border-radius:50%;border:0;background:rgba(0,0,0,.55);color:#fff;font-size:22px;line-height:1;cursor:pointer;z-index:2;">×</button>';
      ov.querySelector("#aiServiceClose").addEventListener("click", closeAiServiceOverlay);
      ov._onKey = (e) => { if (e && e.key === "Escape") closeAiServiceOverlay(); };
      document.body.appendChild(ov);
    }
    const frame = ov.querySelector("#aiServiceFrame");
    if (frame) frame.src = url;
    document.addEventListener("keydown", ov._onKey, true);
    ov.style.display = "block";
  }

  function closeAiServiceOverlay() {
    const ov = document.getElementById("aiServiceOverlay");
    if (!ov) return;
    ov.style.display = "none";
    const frame = ov.querySelector("#aiServiceFrame");
    if (frame) frame.src = "about:blank";
    if (ov._onKey) document.removeEventListener("keydown", ov._onKey, true);
  }

  function switchToCommunity(key) {
    const k = String(key || "").trim();
    if (!k) return;
    try { localStorage.setItem("csp_active_community_v1", k); } catch {}
    try { sessionStorage.setItem("csp_last_cid", k); } catch {}
    try {
      const u = new URL(location.href);
      u.searchParams.set("c", k);
      location.href = u.toString();
    } catch { location.href = `?c=${encodeURIComponent(k)}`; }
  }

  async function openSwitchModal(list, activeKey) {
    const modal = ensureSwitchModal();
    const listEl = modal.querySelector("#communityPickerList");
    const filtersEl = modal.querySelector("#communityPickerFilters");
    const active = String(activeKey || "").trim().toLowerCase();
    const onKey = (e) => { if (e && e.key === "Escape") close(); };
    function close() {
      modal.hidden = true;
      document.body.style.overflow = "";
      modal.querySelectorAll("[data-modal-close]").forEach((x) => x.removeEventListener("click", close));
      document.removeEventListener("keydown", onKey, true);
    }
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    modal.querySelectorAll("[data-modal-close]").forEach((x) => x.addEventListener("click", close));
    document.addEventListener("keydown", onKey, true);
    if (filtersEl) filtersEl.innerHTML = "";
    if (listEl) listEl.innerHTML = `<div class="nw-switch-loading">讀取中…</div>`;

    const items = await Promise.all(list.map(async (it) => {
      let name = it.name;
      let area = "";
      let key = it.key;
      let id = it.id;
      try {
        let data = null;
        if (it.id) {
          const s = await db.collection("communities").doc(it.id).get();
          if (s && s.exists) data = s.data() || {};
        }
        if (!data) {
          for (const f of ["username", "id"]) {
            const q = await db.collection("communities").where(f, "==", it.key).limit(1).get();
            if (q && q.size) { data = q.docs[0].data() || {}; break; }
          }
        }
        if (data) {
          name = String(data.name || name || "").trim();
          area = String(data.area || "").trim();
          key = String(data.username || data.id || key).trim();
          id = String(data.id || id).trim();
        }
      } catch (e) { console.warn("load community for switch failed", e); }
      return { key: key || it.key, id, name: name || key || it.key, area };
    }));

    /* 依社區編號排序 */
    items.sort((a, b) => String(a.key || "").localeCompare(String(b.key || ""), "en", { numeric: true, sensitivity: "base" }));

    const areas = [];
    items.forEach((x) => { if (x.area && !areas.includes(x.area)) areas.push(x.area); });
    const AREA_ORDER = ["台北", "新北", "桃園"];
    areas.sort((a, b) => {
      const ia = AREA_ORDER.indexOf(a);
      const ib = AREA_ORDER.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      return String(a).localeCompare(String(b), "zh-Hant");
    });
    let activeArea = "";

    const renderList = () => {
      if (!listEl) return;
      const shown = activeArea ? items.filter((x) => x.area === activeArea) : items;
      if (!shown.length) {
        listEl.innerHTML = `<div class="nw-switch-loading">目前沒有可切換的社區</div>`;
        return;
      }
      listEl.innerHTML = shown.map((x) => {
        const isActive = Boolean(active) && (x.key.toLowerCase() === active || String(x.id || "").toLowerCase() === active);
        return `
          <div class="community-picker-item">
            <button type="button" class="${isActive ? "community-picker-btn active" : "community-picker-btn"}" data-community-key="${esc(x.key)}">
              <span class="community-picker-name">${esc(x.name)}</span>
              <span class="community-picker-code">${esc(x.key)}</span>
            </button>
          </div>`;
      }).join("");
      listEl.querySelectorAll("[data-community-key]").forEach((btn) => {
        btn.onclick = () => {
          const key = String(btn.getAttribute("data-community-key") || "").trim();
          close();
          if (key) switchToCommunity(key);
        };
      });
      listEl.querySelectorAll(".community-picker-code").forEach((codeEl) => {
        /* 連續點 3 次社區代號才會開啟 AI 服務頁，避免誤觸 */
        let taps = 0;
        let timer = null;
        codeEl.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          taps += 1;
          if (timer) { clearTimeout(timer); timer = null; }
          if (taps >= 3) {
            taps = 0;
            const btn = codeEl.closest("[data-community-key]");
            const key = btn ? String(btn.getAttribute("data-community-key") || "").trim() : String(codeEl.textContent || "").trim();
            if (key) openAiServiceOverlay(key);
            return;
          }
          timer = setTimeout(() => { taps = 0; timer = null; }, 800);
        });
      });
    };

    if (filtersEl && areas.length > 1) {
      filtersEl.innerHTML = areas.map((a) => `<button type="button" class="community-picker-filter-btn" data-community-area="${esc(a)}">${esc(a)}</button>`).join("");
      filtersEl.querySelectorAll("[data-community-area]").forEach((btn) => {
        btn.onclick = () => {
          const next = String(btn.getAttribute("data-community-area") || "").trim();
          activeArea = activeArea === next ? "" : next;
          filtersEl.querySelectorAll("[data-community-area]").forEach((b) => b.classList.toggle("active", String(b.getAttribute("data-community-area") || "") === activeArea));
          renderList();
        };
      });
    }
    renderList();
  }

  /* 系統管理員可切換全部社區：讀取 communities 集合（沿用前台切換選單的資料來源） */
  async function loadAllCommunitiesForSwitch() {
    try {
      const snap = await db.collection("communities").get();
      const out = [];
      const seen = new Set();
      snap.forEach((d) => {
        const v = d.data() || {};
        const key = String(v.username || v.id || d.id || "").trim();
        if (!key) return;
        const low = key.toLowerCase();
        if (seen.has(low)) return;
        seen.add(low);
        out.push({ key, id: String(v.id || d.id || "").trim(), name: String(v.name || "").trim() });
      });
      out.sort((a, b) => String(a.name || a.key).localeCompare(String(b.name || b.key), "zh-Hant"));
      return out;
    } catch (e) {
      console.warn("load all communities for switch failed", e);
      return [];
    }
  }

  function bindCommunitySwitch(opts) {
    const el = opts && opts.el;
    if (!el) return;
    const profile = (opts && opts.profile) || {};
    const list = servedCommunities(profile);
    /* 系統管理員即使未歸屬多個社區，也可切換全部社區 */
    const role = String(profile.role || "").trim().toLowerCase();
    const current = firebase.auth().currentUser;
    const isAdmin = role === "admin" || role === "系統" || role === "系統管理員" || role === "系統管理者"
      || String((current && current.email) || "").trim().toLowerCase() === "nwapp.eason@gmail.com";
    if (list.length <= 1 && !isAdmin) return;
    ensureSwitchStyles();
    el.classList.add("clickable");
    try {
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0");
      if (!el.getAttribute("role")) el.setAttribute("role", "button");
      if (!el.getAttribute("title")) el.setAttribute("title", "點擊切換社區");
    } catch {}
    const open = async (e) => {
      if (e) { try { e.preventDefault(); e.stopPropagation(); } catch {} }
      let items = list;
      if (items.length <= 1) items = await loadAllCommunitiesForSwitch();
      openSwitchModal(items, (opts && opts.activeKey) || "");
    };
    el.onclick = open;
    el.onkeydown = (e) => {
      const k = String((e && e.key) || "");
      if (k === "Enter" || k === " ") open(e);
    };
  }

  /* ==================================================================== */
  /* 「功能」底部上拉選單（僅具 data-wd-func-open 的頁面啟用）              */
  /* ==================================================================== */
  function ensureFuncSheetStyles() {
    if (document.getElementById("wdFuncSheetStyles")) return;
    const st = document.createElement("style");
    st.id = "wdFuncSheetStyles";
    st.textContent = `
      .wc-nav-btn{padding:6px 4px 6px;gap:2px;}
      .wc-nav-btn svg{width:40px;height:40px;}
      #wdFuncSheet .modal-backdrop{background:rgba(17,24,39,.2);opacity:0;transition:opacity .2s ease;}
      #wdFuncSheet.open .modal-backdrop{opacity:1;}
      .wc-func-pop{position:fixed;z-index:1;display:grid;gap:6px;padding:8px;background:linear-gradient(180deg,var(--wc-navy),var(--wc-navy-dark));border:1px solid rgba(255,255,255,.08);border-radius:16px;box-shadow:0 -10px 24px rgba(15,23,42,.35);opacity:0;transform:translateY(8px) scale(.96);transform-origin:bottom center;transition:transform .22s cubic-bezier(.22,.61,.36,1),opacity .22s ease;}
      #wdFuncSheet.open .wc-func-pop{opacity:1;transform:translateY(0) scale(1);}
      .wc-func-item{width:100%;text-align:center;font:inherit;font-size:13px;font-weight:900;color:#94a3b8;background:transparent;border:none;border-radius:12px;padding:10px 6px;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:background .15s ease,color .15s ease;}
      .wc-func-item:active{background:linear-gradient(180deg,var(--wc-red-light),var(--wc-red) 45%,var(--wc-red-dark));color:#fff;}
      .wc-func-sep{height:1px;margin:0 6px;background:var(--wc-red);}
    `;
    document.head.appendChild(st);
  }

  let funcSheetModal = null;
  function ensureFuncSheet() {
    if (funcSheetModal && document.body.contains(funcSheetModal)) return funcSheetModal;
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.id = "wdFuncSheet";
    modal.hidden = true;
    modal.innerHTML = `
      <div class="modal-backdrop" data-wd-func-close="1"></div>
      <div class="wc-func-pop" role="menu" aria-label="功能">
        <button class="wc-func-item" type="button" role="menuitem" data-wd-func-item="journal">日誌</button>
        <div class="wc-func-sep" role="separator"></div>
        <button class="wc-func-item" type="button" role="menuitem" data-wd-func-item="patrol">巡邏</button>
        <div class="wc-func-sep" role="separator"></div>
        <button class="wc-func-item" type="button" role="menuitem" data-wd-func-item="clean">清潔</button>
        <div class="wc-func-sep" role="separator"></div>
        <button class="wc-func-item" type="button" role="menuitem" data-wd-func-item="supervise">督勤</button>
      </div>`;
    document.body.appendChild(modal);
    funcSheetModal = modal;
    return modal;
  }

  function bindFuncSheet(nav, onSelect) {
    const trigger = nav.querySelector("[data-wd-func-open]");
    if (!trigger) return;
    ensureFuncSheetStyles();
    const modal = ensureFuncSheet();
    const pop = modal.querySelector(".wc-func-pop");
    let closeTimer = 0;
    const close = () => {
      if (modal.hidden) return;
      modal.classList.remove("open");
      window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(() => { modal.hidden = true; }, 240);
    };
    const open = () => {
      window.clearTimeout(closeTimer);
      /* 緊貼按鈕上方、寬度與按鈕一致 */
      const r = trigger.getBoundingClientRect();
      pop.style.left = `${Math.round(r.left)}px`;
      pop.style.width = `${Math.round(r.width)}px`;
      pop.style.bottom = `${Math.round(window.innerHeight - r.top + 8)}px`;
      pop.style.top = "auto";
      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("open"));
    };
    trigger.onclick = () => {
      if (modal.hidden || !modal.classList.contains("open")) open();
      else close();
    };
    modal.querySelectorAll("[data-wd-func-close]").forEach((b) => { b.onclick = close; });
    /* 點擊選項後收合，並交由呼叫端決定跳轉目標 */
    modal.querySelectorAll("[data-wd-func-item]").forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute("data-wd-func-item");
        close();
        if (typeof onSelect === "function") onSelect(k);
      };
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modal.hidden) close(); });
  }

  /* ---------- 分頁顯示與權限（由系統後台「帳號 → 工作／幹部」設定，全域共用） ---------- */
  let permCtx = null; // { data, scope, category }
  /* 判斷某分頁／子分頁 key 是否被勾選；尚未載入設定時一律顯示 */
  function isPermEnabled(key) {
    const tabsMod = window.NwWorkerTabs;
    if (!tabsMod || !permCtx || !permCtx.data) return true;
    return tabsMod.isEnabled(permCtx.data, permCtx.scope, permCtx.category, key);
  }

  /* 依「分頁顯示與權限」設定，隱藏功能面板中未勾選的項目（日誌／巡邏／清潔）與其分隔線 */
  function applyFuncSheetVisibility(isEnabled) {
    const modal = (funcSheetModal && document.body.contains(funcSheetModal))
      ? funcSheetModal
      : document.getElementById("wdFuncSheet");
    if (!modal) return true;
    const map = { journal: "func.journal", patrol: "func.patrol", clean: "func.clean", supervise: "func.supervise" };
    const pop = modal.querySelector(".wc-func-pop");
    const kids = pop ? Array.from(pop.children) : [];
    let any = false;
    kids.forEach((el, i) => {
      if (!el.classList || !el.classList.contains("wc-func-item")) return;
      const key = map[el.getAttribute("data-wd-func-item")];
      const show = !key || typeof isEnabled !== "function" ? true : isEnabled(key);
      if (show) any = true;
      el.hidden = !show;
      el.style.display = show ? "" : "none";
      const nxt = kids[i + 1];
      if (nxt && nxt.classList && nxt.classList.contains("wc-func-sep")) {
        nxt.hidden = !show;
        nxt.style.display = show ? "" : "none";
      }
    });
    return any;
  }

  function bootStandalone() {
    const roleKey = String(document.body.getAttribute("data-duty-role") || "manager");
    const meta = ROLE_META[roleKey] || ROLE_META.manager;
    const nav = document.getElementById("wdNav");
    const bodyEl = document.getElementById("wdBody");
    if (!nav || !bodyEl) return;

    document.title = `${meta.category}｜社區系統`;
    const titleEl = document.querySelector(".wc-brand .title");
    if (titleEl) titleEl.textContent = meta.category;

    const els = {
      communityName: document.getElementById("wcCommunityName"),
      userName: document.getElementById("wcUserName"),
      avatar: document.getElementById("wcAvatar"),
      avatarImg: document.getElementById("wcAvatarImg"),
      userChip: document.getElementById("btnUserChip"),
      profileModal: document.getElementById("profileModal"),
      profileCommunity: document.getElementById("profileCommunityText"),
      profileRole: document.getElementById("profileRole"),
      profileName: document.getElementById("profileNameText"),
      profileAvatar: document.getElementById("profileAvatarFallback"),
      profileAvatarImg: document.getElementById("profileAvatarImg"),
    };

    let currentCtx = null;
    let currentTab = "punch";
    let lastAvatarUrl = "";

    function setHeader(name, communityName, profile) {
      if (els.userName) els.userName.textContent = name || "使用者";
      if (els.communityName) els.communityName.textContent = communityName || "社區智慧系統平台";
      if (els.avatar) els.avatar.textContent = initial(name, "");
      lastAvatarUrl = String((profile && (profile.avatarDataUrl || profile.avatar)) || "").trim();
      if (els.avatarImg) {
        if (lastAvatarUrl) {
          els.avatarImg.src = lastAvatarUrl;
          els.avatarImg.style.display = "block";
          if (els.avatar) els.avatar.style.display = "none";
        } else {
          els.avatarImg.removeAttribute("src");
          els.avatarImg.style.display = "none";
          if (els.avatar) els.avatar.style.display = "grid";
        }
      }
    }

    /* 個人資訊彈窗的職務：帳號具明確職務時優先，否則顯示本頁角色（與上方標題一致） */
    function profileRoleLabel() {
      const cat = String((currentCtx && currentCtx.category) || "").trim();
      if (cat && cat !== "住戶" && cat !== "resident" && cat !== "停用") return cat;
      return String((meta && meta.category) || cat || "—");
    }

    function openProfileModal() {
      const modal = els.profileModal;
      if (!modal) return;
      if (els.profileCommunity) els.profileCommunity.textContent = (currentCtx && (currentCtx.communityName || currentCtx.communityId)) || "—";
      if (els.profileRole) els.profileRole.textContent = profileRoleLabel();
      if (els.profileName) els.profileName.textContent = (currentCtx && currentCtx.userName) || "—";
      if (els.profileAvatarImg) {
        if (lastAvatarUrl) {
          els.profileAvatarImg.src = lastAvatarUrl;
          els.profileAvatarImg.style.display = "block";
          if (els.profileAvatar) els.profileAvatar.style.display = "none";
        } else {
          els.profileAvatarImg.removeAttribute("src");
          els.profileAvatarImg.style.display = "none";
          if (els.profileAvatar) {
            els.profileAvatar.style.display = "grid";
            els.profileAvatar.textContent = initial(currentCtx && currentCtx.userName, "");
          }
        }
      }
      modal.hidden = false;
      if (els.userChip) els.userChip.setAttribute("aria-expanded", "true");
      document.body.style.overflow = "hidden";
      fillProfileShift();
    }

    /* 將原「設定」分頁的班別時間填入個人資訊彈窗 */
    async function fillProfileShift() {
      const host = document.getElementById("profileShiftList");
      const noteEl = document.getElementById("profileShiftNote");
      if (!host) return;
      const cid = currentCtx && currentCtx.communityId;
      let data = null;
      try {
        if (cid) {
          const snap = await dutySettingRef(cid).get();
          data = snap && snap.exists ? (snap.data() || {}) : null;
        }
      } catch (e) { console.warn("load duty settings for profile failed", e); }
      const duty = mergedDuty(data);
      const cat = String((currentCtx && currentCtx.category) || "").trim();
      const roleList = (duty.roleShifts && duty.roleShifts[cat]) || [];
      const shifts = roleList.length
        ? roleList.map((x) => ({ name: String(x.name || ""), start: String(x.start || ""), end: String(x.end || "") }))
        : (Array.isArray(duty.shifts) ? duty.shifts : DEFAULT_DUTY.shifts).filter((n) => String(n) !== "休假").map((n) => ({ name: String(n), start: "", end: "" }));
      host.innerHTML = shifts.length
        ? shifts.map((s) => `<div class="r"><span class="k">${esc(s.name)}</span><span class="v">${s.start && s.end ? esc(s.start) + " ~ " + esc(s.end) : "—"}</span></div>`).join("")
        : `<div class="r"><span class="k">班別</span><span class="v">尚未設定</span></div>`;
      if (noteEl) {
        if (duty.note) { noteEl.textContent = duty.note; noteEl.style.display = "block"; }
        else { noteEl.textContent = ""; noteEl.style.display = "none"; }
      }
    }

    function closeProfileModal() {
      const modal = els.profileModal;
      if (!modal) return;
      modal.hidden = true;
      if (els.userChip) els.userChip.setAttribute("aria-expanded", "false");
      document.body.style.overflow = "";
    }

    function bindProfileModal() {
      const modal = els.profileModal;
      if (!modal) return;
      modal.querySelectorAll("[data-wc-modal-close]").forEach((b) => { b.onclick = closeProfileModal; });
      const c1 = document.getElementById("wcProfileClose");
      if (c1) c1.onclick = closeProfileModal;
      const c2 = document.getElementById("wcProfileCloseFt");
      if (c2) c2.onclick = closeProfileModal;
      const out = document.getElementById("wcProfileSignOut");
      if (out) out.onclick = () => {
        out.disabled = true;
        out.textContent = "登出中…";
        auth.signOut().then(() => { location.href = "index.html"; }).catch(() => { out.disabled = false; out.textContent = "登出"; });
      };
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && els.profileModal && !els.profileModal.hidden) closeProfileModal();
      });
    }

    function showDenied() {
      bodyEl.classList.remove("wc-split");
      bodyEl.innerHTML = `<section class="wc-card"><div class="wc-empty">此帳號無工作人員權限，請聯絡社區管理員。</div>
        <button class="wc-btn primary" type="button" id="wdDeniedOut">登出</button></section>`;
      const b = bodyEl.querySelector("#wdDeniedOut");
      if (b) b.onclick = () => { auth.signOut().then(() => { location.href = "index.html"; }).catch(() => {}); };
    }

    /* 卸載內嵌的清潔／打卡模組（由 worker-clean.js 提供） */
    function unmountClean() {
      const clean = window.NwWorkerClean;
      if (clean && typeof clean.unmount === "function") {
        try { clean.unmount(); } catch (err) { console.warn("clean unmount failed", err); }
      }
    }

    /* 「功能 → 清潔／巡邏／督勤」：內嵌清潔模組的子分頁（各模組獨立、資料分開） */
    function openCleanTab(mode, sub) {
      currentTab = "clean";
      bodyEl.scrollTop = 0;
      bodyEl.classList.remove("wc-split");
      nav.querySelectorAll("[data-wd-tab]").forEach((b) => b.removeAttribute("aria-current"));
      const funcBtn = nav.querySelector("[data-wd-func-open]");
      if (funcBtn) funcBtn.setAttribute("aria-current", "page");
      const clean = window.NwWorkerClean;
      if (!clean || typeof clean.mount !== "function") {
        bodyEl.innerHTML = `<section class="wc-card"><div class="wc-empty">清潔模組載入中…</div></section>`;
        return;
      }
      clean.mount({
        root: bodyEl,
        communityId: currentCtx ? currentCtx.communityId : "",
        user: currentCtx ? currentCtx.user : null,
        profile: currentCtx ? currentCtx.profile : {},
        userName: currentCtx ? currentCtx.userName : "",
        communityName: currentCtx ? currentCtx.communityName : "",
        mode: (mode === "patrol" || mode === "supervise") ? mode : "clean",
        sub: sub || "punch",
        toast,
      });
    }

    function showTab(t) {
      if (t === "clean") { openCleanTab("clean"); return; }
      if (!tabs[t]) return;
      if (currentTab === "clean") unmountClean();
      currentTab = t;
      bodyEl.scrollTop = 0;
      const view = tabs[t](currentCtx);
      bodyEl.innerHTML = view.html;
      if (view.bind) view.bind(bodyEl);
      nav.querySelectorAll("[data-wd-tab]").forEach((b) => {
        if (b.getAttribute("data-wd-tab") === t) b.setAttribute("aria-current", "page");
        else b.removeAttribute("aria-current");
      });
      const funcBtn = nav.querySelector("[data-wd-func-open]");
      if (funcBtn) {
        if (t === "journal") funcBtn.setAttribute("aria-current", "page");
        else funcBtn.removeAttribute("aria-current");
      }
    }

    /* 依系統後台「帳號 → 工作／幹部」的分頁顯示與權限設定，隱藏未勾選的分頁 */
    function applyTabPerms() {
      if (!permCtx || !permCtx.data) return;
      const en = isPermEnabled;
      nav.querySelectorAll("[data-wd-tab]").forEach((b) => {
        const k = b.getAttribute("data-wd-tab");
        if (!k) return;
        const show = en(k);
        b.hidden = !show;
        b.style.display = show ? "" : "none";
      });
      const anyItem = applyFuncSheetVisibility(en);
      const funcBtn = nav.querySelector("[data-wd-func-open]");
      if (funcBtn) {
        funcBtn.hidden = !anyItem;
        funcBtn.style.display = anyItem ? "" : "none";
      }
      const curBtn = nav.querySelector(`[data-wd-tab="${currentTab}"]`);
      if (curBtn && curBtn.hidden) {
        const first = Array.from(nav.querySelectorAll("[data-wd-tab]")).find((b) => !b.hidden);
        if (first) showTab(first.getAttribute("data-wd-tab"));
      }
    }

    nav.querySelectorAll("[data-wd-tab]").forEach((b) => {
      b.onclick = () => {
        const t = b.getAttribute("data-wd-tab");
        if (!currentCtx) return;
        showTab(t);
      };
    });
    bindFuncSheet(nav, (k) => {
      if (k === "journal") showTab("journal");
      else if (k === "clean") openCleanTab("clean");
      else if (k === "patrol") openCleanTab("patrol");
      else if (k === "supervise") openCleanTab("supervise");
    });
    if (els.userChip) els.userChip.onclick = () => openProfileModal();
    // 通知彈跳視窗：於原頁面上層覆蓋（iframe 載入 message.html，90% 大小）
    function closeMsgOverlay() {
      const ov = document.getElementById("wcNotifyModal");
      if (!ov) return;
      ov.hidden = true;
      const fr = ov.querySelector("iframe");
      if (fr) { try { fr.src = "about:blank"; } catch (e) {} }
    }
    function openMsgOverlay(url) {
      let ov = document.getElementById("wcNotifyModal");
      if (!ov) {
        ov = document.createElement("div");
        ov.className = "wc-notify-modal";
        ov.id = "wcNotifyModal";
        ov.hidden = true;
        ov.innerHTML =
          '<div class="wc-notify-backdrop" data-nw-msg-close="1"></div>' +
          '<div class="wc-notify-panel" role="dialog" aria-modal="true" aria-label="訊息通知">' +
            '<button class="wc-notify-close" type="button" data-nw-msg-close="1" aria-label="關閉">×</button>' +
            '<iframe title="訊息通知" src="about:blank"></iframe>' +
          '</div>';
        document.body.appendChild(ov);
        ov.addEventListener("click", (ev) => {
          const t = ev.target;
          if (t && t.closest && t.closest("[data-nw-msg-close]")) closeMsgOverlay();
        });
        try {
          window.addEventListener("message", (ev) => {
            const d = ev && ev.data ? ev.data : null;
            if (d && d.type === "NW_MSG_CLOSE") closeMsgOverlay();
          });
          document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") closeMsgOverlay(); });
        } catch (e) {}
      }
      const fr = ov.querySelector("iframe");
      if (fr) { try { fr.src = url; } catch (e) {} }
      ov.hidden = false;
    }
    const notifyBtn = document.getElementById("wcNotifyBtn");
    if (notifyBtn) notifyBtn.onclick = () => {
      const cid = (currentCtx && currentCtx.communityId) || activeCommunityId();
      const url = "message.html" + (cid ? `?c=${encodeURIComponent(cid)}` : "");
      openMsgOverlay(url);
    };
    bindProfileModal();

    auth.onAuthStateChanged(async (user) => {
      teardown();
      unmountClean();
      if (!user) {
        const cid = activeCommunityId();
        location.href = "index.html" + (cid ? `?c=${encodeURIComponent(cid)}` : "");
        return;
      }
      const profile = await loadProfile(user);
      const rawCid = activeCommunityId();
      const cid = await resolveCommunityDocId(rawCid);
      const legacyCid = (rawCid && rawCid !== cid) ? rawCid : "";
      const communityName = await resolveCommunityName(profile, cid);
      const name = displayName(profile, user);
      setHeader(name, communityName, profile);
      currentCtx = {
        db,
        cid,
        uid: user.uid,
        userName: name,
        category: String((profile && profile.category) || "").trim() || meta.category,
        role: roleKey,
        communityId: cid,
        communityName,
        user,
        profile,
      };
      if (!isAllowedWorker(profile, user)) { showDenied(); return; }
      migrateLegacyDutyData(legacyCid, cid, user.uid).catch(() => {});
      bindCommunitySwitch({ el: els.communityName, profile, activeKey: cid });
      try {
        const tabsMod = window.NwWorkerTabs;
        if (isSystemAdmin(profile, user)) {
          permCtx = null; // 系統管理員顯示全部分頁與子分頁
        } else if (tabsMod && typeof tabsMod.loadCached === "function") {
          permCtx = {
            data: await tabsMod.loadCached(db),
            scope: roleKey === "company" ? "company" : "worker",
            category: String((currentCtx && currentCtx.category) || meta.category || "").trim(),
          };
          applyTabPerms();
        }
      } catch (e) { console.warn("load worker tab permissions failed", e); }
      showTab(currentTab);
      /* QR code 深層連結：?func=clean|patrol|supervise 直接開啟對應的功能模組 */
      const qFunc = String(getParam("func") || "").trim();
      if (qFunc === "clean" || qFunc === "patrol" || qFunc === "supervise") openCleanTab(qFunc);
    });

    window.addEventListener("pagehide", () => { try { teardown(); } catch {} try { unmountClean(); } catch {} });
  }

  /* 在「個人資訊」彈窗加入「課程達成」入口（開啟學習護照） */
  function ensureProfilePassEntry() {
    const modal = document.getElementById("profileModal");
    if (!modal) return;
    const ft = modal.querySelector(".modal-ft");
    if (!ft) return;

    /* 幹部專用：社區後台入口（置於「課程達成」左側），可於幹部頁與社區後台來回切換 */
    const roleKey = String(document.body.getAttribute("data-duty-role") || "").trim();
    if (roleKey === "company" && !ft.querySelector("#wcProfileCommunity")) {
      const communityBtn = document.createElement("button");
      communityBtn.type = "button";
      communityBtn.id = "wcProfileCommunity";
      communityBtn.setAttribute("aria-label", "社區後台");
      communityBtn.title = "社區後台";
      communityBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4.5 10.3 12 5.7l7.5 4.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path><path d="M6.2 10.3V19h11.6v-8.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path><path d="M9 19v-5.3h6V19" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
      communityBtn.addEventListener("click", () => {
        const cid = activeCommunityId();
        try { sessionStorage.setItem("csp_role", "community"); } catch {}
        location.href = "admin.html" + (cid ? "?c=" + encodeURIComponent(cid) : "") + "#community/community-dashboard";
      });
      ft.insertBefore(communityBtn, ft.firstChild);
    }

    if (ft.querySelector("#wcProfilePass")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "wcProfilePass";
    btn.className = "btn";
    btn.textContent = "課程達成";
    btn.addEventListener("click", () => {
      const cid = activeCommunityId();
      location.href = "worker-pass.html" + (cid ? "?c=" + encodeURIComponent(cid) : "");
    });
    const communityBtn = ft.querySelector("#wcProfileCommunity");
    if (communityBtn) ft.insertBefore(btn, communityBtn.nextSibling);
    else ft.insertBefore(btn, ft.firstChild);
  }

  function boot() {
    if (document.getElementById("wdBody")) bootStandalone();
    ensureProfilePassEntry();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
