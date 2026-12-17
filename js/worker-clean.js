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

  /* 掃碼鏡頭：手機／平板預設使用「後鏡頭」（適合掃描巡邏點 QR code），失敗時自動改用前鏡頭 */
  async function nwStartScannerWithFacing(scanner, options, onScan, onErr) {
    const order = ["environment", "user"];
    let lastErr = null;
    for (let i = 0; i < order.length; i++) {
      try {
        await scanner.start({ facingMode: order[i] }, options, onScan, onErr);
        return;
      } catch (e) {
        lastErr = e;
        try { await scanner.stop(); } catch {}
      }
    }
    throw lastErr || new Error("camera-unavailable");
  }

  const WORK_CATEGORIES = ["總幹事", "秘書", "清潔", "機電", "保全"];

  const el = {
    body: document.getElementById("wcBody"),
    nav: document.getElementById("wcNav"),
    communityName: document.getElementById("wcCommunityName"),
    userName: document.getElementById("wcUserName"),
    avatar: document.getElementById("wcAvatar"),
    avatarImg: document.getElementById("wcAvatarImg"),
    userChip: document.getElementById("btnUserChip"),
    toast: document.getElementById("wcToast"),
    profileModal: document.getElementById("profileModal"),
    profileCommunity: document.getElementById("profileCommunityText"),
    profileRole: document.getElementById("profileRole"),
    profileName: document.getElementById("profileNameText"),
    profileAvatar: document.getElementById("profileAvatarFallback"),
    profileAvatarImg: document.getElementById("profileAvatarImg"),
  };

  const state = {
    user: null,
    profile: {},
    communityId: "",
    communityName: "",
    communityCode: "",    // 社區代號（communities.username），督勤打卡點代號使用
    tab: "punch",
    mode: "clean",        // "clean" | "patrol" | "supervise"：「功能 → 清潔／巡邏／督勤」為三個獨立模組
    sub: "punch",         // 目前子分頁：punch（打卡）| report（通報）| record（紀錄）| settings（設定）
    reportFilter: "all",
    reportDate: todayKey(),
    todayCheckin: null,
    todayShift: "",
    dutySettings: null,
    recordDay: null,
    recordDate: "",
    recSub: "checkin",
    schedule: {},
    schedMonth: "",
    schedView: "list",
    schedCheckins: {},
    reports: [],
    locations: [],
    patrols: [],
    patrolDate: "",
    recordPatrols: [],
    userNames: {},
    highlightPatrolId: "",
    autoPatrolHandled: false,
    reportsUnsub: null,
    locationsUnsub: null,
    checkinUnsub: null,
    shiftUnsub: null,
    settingsUnsub: null,
    recordUnsub: null,
    recordPatrolUnsub: null,
    scheduleUnsub: null,
    schedCkUnsub: null,
    patrolsUnsub: null,
    scanner: null,
    ready: false,
  };

  /* 內嵌模式：由其他工作人員頁（總幹事、秘書、保全、機電等）掛載「清潔／打卡」分頁 */
  let embedRoot = null;   // 內嵌時的內容容器
  let embedCtx = null;    // 內嵌時的宿主資訊（含 toast）

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function todayKey(d) {
    const t = d instanceof Date ? d : new Date();
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
  }
  function monthKeyOf(d) {
    const t = d instanceof Date ? d : new Date();
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}`;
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
  function dateKeyOfTs(ts) {
    const d = toDateObj(ts);
    return d ? todayKey(d) : "";
  }
  function fmtTime(ts) {
    if (!ts) return "--:--";
    let d = null;
    if (ts.toDate) d = ts.toDate();
    else if (ts instanceof Date) d = ts;
    else d = new Date(ts);
    if (!d || isNaN(d.getTime())) return "--:--";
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
      const n = document.getElementById("wcClock");
      if (!n) { if (clockTimer) { clearInterval(clockTimer); clockTimer = null; } return; }
      n.textContent = fmtClock(new Date());
    };
    tick();
    if (!clockTimer) clockTimer = setInterval(tick, 1000);
  }
  function fmtDateTime(ts) {
    if (!ts) return "";
    let d = null;
    if (ts.toDate) d = ts.toDate();
    else if (ts instanceof Date) d = ts;
    else d = new Date(ts);
    if (!d || isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
  function msOf(ts) {
    if (!ts) return 0;
    if (ts.toMillis) return ts.toMillis();
    if (ts instanceof Date) return ts.getTime();
    const n = new Date(ts).getTime();
    return isNaN(n) ? 0 : n;
  }
  /* 依班別時間判定打卡狀態：正常→ok（綠底）／遲到、早退→bad（紅底） */
  function toDateObj(ts) {
    if (!ts) return null;
    if (ts.toDate) return ts.toDate();
    if (ts instanceof Date) return ts;
    const d = new Date(ts);
    return isNaN(d.getTime()) ? null : d;
  }
  function hmToMin(hm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || "").trim());
    if (!m) return null;
    const h = Number(m[1]), mi = Number(m[2]);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function minOfDay(ts) {
    const d = toDateObj(ts);
    return d ? d.getHours() * 60 + d.getMinutes() : null;
  }
  function shiftWindow(category, shiftName) {
    const ds = state.dutySettings || {};
    const rs = ds.roleShifts || {};
    const list = Array.isArray(rs[category]) ? rs[category] : [];
    const def = list.find((x) => x && String(x.name || "") === String(shiftName || ""));
    const start = (def && def.start) || ds.workStart || "08:00";
    const end = (def && def.end) || ds.workEnd || "17:00";
    return { start: String(start || ""), end: String(end || "") };
  }
  function punchBoxCls(ts, limitMin, isIn) {
    if (!ts) return "";
    const cur = minOfDay(ts);
    if (cur == null || limitMin == null) return "ok";
    if (isIn) return cur > limitMin ? "bad" : "ok";
    return cur < limitMin ? "bad" : "ok";
  }
  function toast(msg, isErr) {
    if (embedCtx && typeof embedCtx.toast === "function") { embedCtx.toast(msg, isErr); return; }
    if (!el.toast) return;
    el.toast.textContent = String(msg || "");
    el.toast.classList.toggle("show", true);
    el.toast.style.background = isErr ? "rgba(220,38,38,.95)" : "rgba(17,24,39,.94)";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.toast.classList.remove("show"); }, 2200);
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
  function initial(name, email) {
    const s = String(name || email || "清").trim();
    return s ? s.slice(0, 1).toUpperCase() : "清";
  }
  /* 目前模式的顯示名稱：「清潔」「巡邏」或「督勤」 */
  function modeLabel() {
    if (state.mode === "patrol") return "巡邏";
    if (state.mode === "supervise") return "督勤";
    return "清潔";
  }
  /* 目前模式的集合前綴與權限 key（三個模組資料各自獨立） */
  function modeKey() {
    if (state.mode === "patrol") return "patrol";
    if (state.mode === "supervise") return "supervise";
    return "clean";
  }
  /* 督勤模組的固定打卡點文件 ID（每個社區一個，代號為「<社區代號>_Check」） */
  const SUPERVISE_CHECK_ID = "supervise_check";
  /* 督勤模組僅有「打卡／紀錄／設定」三個子分頁（沒有通報子分頁） */
  function hasReportTab() { return state.mode !== "supervise"; }

  /* ---------- 分頁顯示與權限（由系統後台「帳號 → 工作」設定，全域共用） ---------- */
  let tabPerms = null;
  function permCategory() {
    const cat = String((state.profile && (state.profile.category || state.profile.role)) || "").trim();
    if (cat && cat !== "住戶" && cat !== "resident" && cat !== "停用") return cat;
    return "清潔";
  }
  /* 清潔／巡邏／督勤模組四個子分頁的權限 key：func.clean.* / func.patrol.* / func.supervise.* */
  function subEnabled(sub) {
    const tabsMod = window.NwWorkerTabs;
    if (!tabsMod || !tabPerms) return true;
    const mode = modeKey();
    return tabsMod.isEnabled(tabPerms, "worker", permCategory(), `func.${mode}.${sub}`);
  }
  /* 「打卡」分頁的子分頁（打卡／班表）權限 key：record.checkin / record.schedule */
  function recSubEnabled(sub) {
    const tabsMod = window.NwWorkerTabs;
    if (!tabsMod || !tabPerms) return true;
    return tabsMod.isEnabled(tabPerms, "worker", permCategory(), "record." + sub);
  }
  /* 系統管理員：不受「分頁顯示與權限」設定限制，一律顯示全部分頁與子分頁 */
  function isSysAdmin() {
    const role = String((state.profile && state.profile.role) || "").trim();
    if (role === "系統" || role === "系統管理員" || role === "系統管理者" || role === "admin") return true;
    const email = String((state.user && state.user.email) || "").trim().toLowerCase();
    return email === "nwapp.eason@gmail.com";
  }
  /* 獨立頁（worker-clean.html）：依權限設定隱藏底部主分頁與功能面板項目 */
  function applyStandalonePerms() {
    const tabsMod = window.NwWorkerTabs;
    if (!tabsMod || !tabPerms || !el.nav) return;
    const cat = permCategory();
    const en = (k) => tabsMod.isEnabled(tabPerms, "worker", cat, k);
    el.nav.querySelectorAll("[data-wc-tab]").forEach((b) => {
      const k = b.getAttribute("data-wc-tab");
      if (!k) return;
      const show = en(k);
      b.hidden = !show;
      b.style.display = show ? "" : "none";
    });
    const duty = window.NwWorkerDuty;
    const anyItem = (duty && typeof duty.applyFuncSheetVisibility === "function")
      ? duty.applyFuncSheetVisibility(en)
      : true;
    const funcBtn = el.nav.querySelector("[data-wd-func-open]");
    if (funcBtn) {
      funcBtn.hidden = !anyItem;
      funcBtn.style.display = anyItem ? "" : "none";
    }
    const curBtn = el.nav.querySelector(`[data-wc-tab="${state.tab}"]`);
    if (curBtn && curBtn.hidden) {
      const first = Array.from(el.nav.querySelectorAll("[data-wc-tab]")).find((b) => !b.hidden);
      if (first) switchTab(first.getAttribute("data-wc-tab"));
    }
  }
  /* 依目前模式取得集合：清潔模組用 clean_*、巡邏模組用 patrol_*、督勤模組用 supervise_*（互不影響） */
  function collOf(name) {
    return db.collection("communities").doc(state.communityId).collection(`${modeKey()}_${name}`);
  }
  function reportsRef() { return collOf("reports"); }
  function locationsRef() { return collOf("locations"); }
  function patrolsRef() { return collOf("patrols"); }
  function checkinsRef() { return collOf("checkins"); }
  function schedulesRef() { return db.collection("communities").doc(state.communityId).collection("duty_schedules"); }
  function dutySettingRef() { return db.collection("communities").doc(state.communityId).collection("settings").doc("duty"); }
  function todayCheckinId() { return `${String(state.user && state.user.uid || "").trim()}_${todayKey()}`; }
  function kindOf(loc) {
    const k = String((loc && loc.kind) || "").trim();
    return (k === "patrol" || k === "both") ? k : "report";
  }
  function isPatrolLoc(loc) { const k = kindOf(loc); return k === "patrol" || k === "both"; }
  /* 清潔重點（預設「清潔」）與勾選方式 */
  function pointsOf(loc) {
    const arr = (loc && loc.points) || [];
    const list = Array.isArray(arr) ? arr.map((x) => String(x || "").trim()).filter(Boolean) : [];
    return list.length ? list : ["清潔"];
  }
  function pointModeOf(loc) { return String((loc && loc.pointMode) || "multi") === "single" ? "single" : "multi"; }
  function patrolLocs() {
    return state.locations.filter((l) => l.enabled !== false && isPatrolLoc(l));
  }
  function patrolDone(locId) {
    if (state.patrols.some((p) => String(p.locationId || "") === String(locId || ""))) return true;
    return pendingPatrolDone(locId);
  }

  /* ---------- 巡邏打卡離線暫存 ---------- */
  const PATROL_QUEUE_KEY_BASE = "nw_patrol_queue_v1";
  function patrolQueueKey() { return `${PATROL_QUEUE_KEY_BASE}_${modeKey()}`; }
  function loadPatrolQueue() {
    try { const a = JSON.parse(localStorage.getItem(patrolQueueKey()) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
  }
  function savePatrolQueue(q) {
    try { localStorage.setItem(patrolQueueKey(), JSON.stringify(q)); } catch (e) { console.warn("save queue failed", e); }
  }
  function enqueuePatrol(item) {
    const q = loadPatrolQueue().filter((x) => !(x.dateKey === item.dateKey && String(x.locationId) === String(item.locationId)));
    q.push(item);
    savePatrolQueue(q);
  }
  function dequeuePatrol(dateKey, locationId) {
    savePatrolQueue(loadPatrolQueue().filter((x) => !(x.dateKey === dateKey && String(x.locationId) === String(locationId))));
  }
  function pendingPatrolDone(locId) {
    const dk = state.patrolDate || todayKey();
    return loadPatrolQueue().some((x) => x.dateKey === dk && String(x.locationId) === String(locId || ""));
  }
  function queuePatrolCheckin(loc, source, extra) {
    const ex = extra || {};
    enqueuePatrol({
      dateKey: state.patrolDate || todayKey(),
      locationId: loc.id,
      locationName: loc.name || "",
      zone: loc.zone || "",
      uid: state.user ? state.user.uid : "",
      name: state.userName || "",
      source: source || "worker",
      points: Array.isArray(ex.points) ? ex.points : [],
      allPoints: pointsOf(loc),
      photo: String(ex.photo || ""),
      atMs: Date.now(),
    });
  }
  let flushingPatrols = false;
  async function flushPatrolQueue() {
    if (flushingPatrols) return;
    if (!state.communityId || !state.user) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const q = loadPatrolQueue();
    if (!q.length) return;
    flushingPatrols = true;
    let sent = 0;
    try {
      for (const item of q.slice()) {
        try {
          const at = firebase.firestore.Timestamp.fromMillis(Number(item.atMs) || Date.now());
          await patrolsRef().doc(`${item.dateKey}__${item.locationId}`).set({
            communityId: state.communityId,
            dateKey: item.dateKey,
            locationId: item.locationId,
            locationName: item.locationName || "",
            zone: item.zone || "",
            uid: item.uid || "",
            name: item.name || "",
            source: item.source || "worker",
            points: Array.isArray(item.points) ? item.points : [],
            allPoints: Array.isArray(item.allPoints) ? item.allPoints : [],
            photo: String(item.photo || ""),
            createdAt: at,
            updatedAt: serverTs(),
            offlineQueued: true,
          }, { merge: true });
          dequeuePatrol(item.dateKey, item.locationId);
          sent += 1;
        } catch (e) {
          console.warn("flush patrol failed", e);
          break;
        }
      }
    } finally {
      flushingPatrols = false;
    }
    if (sent) {
      toast(`已同步上傳 ${sent} 筆打卡`);
      refreshCleanGroup("punch");
    }
  }

  /* ---------- auth ---------- */
  function isAllowedWorker(profile, user) {
    const role = String((profile && profile.role) || "").trim();
    const cat = String((profile && profile.category) || "").trim();
    if (role === "住戶" || role === "resident" || role === "停用") return false;
    if (role === "工作" || role === "worker" || role === "清潔" || role === "清潔人員") return true;
    if (WORK_CATEGORIES.includes(cat)) return true;
    // 系統管理員可預覽
    if (role === "系統" || role === "系統管理員" || role === "系統管理者" || role === "admin") return true;
    return !!(user && user.email === "nwapp.eason@gmail.com");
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
    state.profile = data;
    const name = String(data.displayName || data.name || data.fullName || user.displayName || user.email || "").trim();
    state.userName = name;
    if (el.userName) el.userName.textContent = name || "使用者";
    if (el.avatar) el.avatar.textContent = initial(name, user.email);
    const avatarUrl = String(data.avatarDataUrl || data.avatar || "").trim();
    if (el.avatarImg) {
      if (avatarUrl) {
        el.avatarImg.src = avatarUrl;
        el.avatarImg.style.display = "block";
        if (el.avatar) el.avatar.style.display = "none";
      } else {
        el.avatarImg.removeAttribute("src");
        el.avatarImg.style.display = "none";
        if (el.avatar) el.avatar.style.display = "grid";
      }
    }
  }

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

  async function resolveCommunity() {
    // ?c= 可能是社區代號(username)或社區文件 ID；統一解析為文件 ID，
    // 確保與住戶端/管理端寫入的 communities/{docId}/... 路徑一致，才能即時同步清潔通報等資料。
    const rawKey = activeCommunityId();
    const cid = await resolveCommunityDocId(rawKey);
    state.communityId = cid;
    state.communityCode = ""; // 社區代號需依新社區重新解析（督勤打卡點代號使用）
    // 舊版打卡可能寫在 communities/{代號}/clean_checkins，記錄下來以便搬移
    state.legacyCommunityId = (rawKey && rawKey !== cid) ? rawKey : "";
    const profile = state.profile || {};
    const names = Array.isArray(profile.communityNames) ? profile.communityNames : [];
    const ids = Array.isArray(profile.communityIds) ? profile.communityIds : [];
    let name = "";
    const idx = ids.map((x) => String(x || "").trim()).indexOf(String(cid).trim());
    if (idx >= 0 && names[idx]) name = String(names[idx]);
    if (!name && profile.communityName) name = String(profile.communityName);
    if (!name && cid && cid !== "default") {
      try {
        const snap = await db.collection("communities").doc(String(cid)).get();
        if (snap && snap.exists) name = String((snap.data() || {}).name || "").trim();
      } catch (e) { console.warn("resolve community name failed", e); }
      if (!name) {
        try {
          const q = await db.collection("communities").where("username", "==", String(cid)).limit(1).get();
          if (q && q.size) name = String((q.docs[0].data() || {}).name || "").trim();
        } catch (e) { console.warn("resolve community name by username failed", e); }
      }
    }
    state.communityName = name;
    if (el.communityName) el.communityName.textContent = name || cid || "社區智慧系統平台";
  }

  /* 打卡紀錄的執行人姓名：優先取紀錄存的 name，其次本人姓名，最後以 uid 反查使用者 */
  function patrolWho(x) {
    const rec = x || {};
    const n = String(rec.name || "").trim();
    if (n) return n;
    const uid = String(rec.uid || "").trim();
    if (!uid) return "";
    if (state.user && uid === String(state.user.uid || "")) return String(state.userName || "").trim();
    return String((state.userNames || {})[uid] || "").trim();
  }
  /* 補齊紀錄中缺少姓名的使用者（以 uid 反查 users 集合）；有補到資料時回傳 true */
  async function hydrateRecordUsers(list) {
    const cache = state.userNames || (state.userNames = {});
    const need = [];
    (Array.isArray(list) ? list : []).forEach((x) => {
      const rec = x || {};
      if (String(rec.name || "").trim()) return;
      const uid = String(rec.uid || "").trim();
      if (!uid) return;
      if (state.user && uid === String(state.user.uid || "")) return;
      if (cache[uid] || need.indexOf(uid) >= 0) return;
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
          if (nm) { cache[uid] = nm; changed = true; }
        }
      } catch (e) { /* 個別查詢失敗不影響其他紀錄 */ }
    }
    return changed;
  }
  /* 確保已解析社區名稱（內嵌模式可能未帶入），供 PDF 標頭顯示 */
  async function ensureCommunityName() {
    if (String(state.communityName || "").trim()) return state.communityName;
    const cid = String(state.communityId || "").trim();
    if (!cid || cid === "default") return "";
    try {
      const snap = await db.collection("communities").doc(cid).get();
      if (snap && snap.exists) {
        const nm = String((snap.data() || {}).name || "").trim();
        if (nm) { state.communityName = nm; return nm; }
      }
    } catch (e) { console.warn("ensure community name failed", e); }
    return "";
  }

  // 舊版打卡資料可能寫在「社區代號」路徑下，搬移到社區文件 ID 路徑，
  // 讓本人與管理端都能看到相同資料（僅搬移本人本月紀錄，失敗時靜默略過）。
  async function migrateLegacyCheckins() {
    const legacyKey = String(state.legacyCommunityId || "").trim();
    const uid = String(state.user && state.user.uid || "").trim();
    if (!legacyKey || !uid) return;
    const flagKey = `csp_clean_checkin_migrated_${state.communityId}`;
    try { if (sessionStorage.getItem(flagKey)) return; } catch {}
    const mk = todayKey().slice(0, 7);
    let snap = null;
    try {
      snap = await db.collection("communities").doc(legacyKey).collection("clean_checkins")
        .where("workDate", ">=", `${mk}-01`).where("workDate", "<=", `${mk}-31`).get();
    } catch (e) { console.warn("legacy checkins read failed", e); return; }
    try { sessionStorage.setItem(flagKey, "1"); } catch {}
    if (!snap || !snap.size) return;
    const batch = db.batch();
    let n = 0;
    snap.forEach((d) => {
      const x = d.data() || {};
      if (String(x.uid || "") !== uid) return;
      batch.set(checkinsRef().doc(String(d.id)), x, { merge: true });
      n += 1;
    });
    if (!n) return;
    try { await batch.commit(); console.info(`migrated ${n} legacy clean checkins`); }
    catch (e) { console.warn("legacy checkins migrate failed", e); }
  }

  /* ---------- subscriptions ---------- */
  function startSubscriptions() {
    stopSubscriptions();
    if (!state.communityId) return;
    state.checkinUnsub = checkinsRef().doc(todayCheckinId()).onSnapshot((doc) => {
      state.todayCheckin = doc && doc.exists ? (doc.data() || {}) : null;
      if (state.tab === "punch") renderPunch();
    }, (err) => console.warn("checkin listen failed", err));

    state.shiftUnsub = schedulesRef().doc(todayKey()).onSnapshot((doc) => {
      const d = doc && doc.exists ? (doc.data() || {}) : {};
      const shifts = d.shifts || {};
      state.todayShift = String(shifts[String(state.user && state.user.uid || "")] || "");
      if (state.tab === "punch") renderPunch();
    }, (err) => { console.warn("shift listen failed", err); state.todayShift = ""; });

    state.settingsUnsub = dutySettingRef().onSnapshot((doc) => {
      state.dutySettings = doc && doc.exists ? (doc.data() || {}) : null;
      if (state.tab === "punch") renderPunch();
    }, (err) => { console.warn("duty settings listen failed", err); state.dutySettings = null; });

    watchRecordDay(state.recordDate || todayKey());

    state.schedMonth = monthKeyOf(new Date());
    watchScheduleMonth();

    state.reportsUnsub = reportsRef().orderBy("createdAt", "desc").limit(100).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => list.push(Object.assign({ id: d.id }, d.data())));
      state.reports = list;
      if (state.tab === "clean") refreshCleanGroup("report");
      else if (state.tab === "punch") renderPunch();
    }, (err) => {
      console.warn("reports listen failed", err);
      state.reports = [];
      if (state.tab === "clean") refreshCleanGroup("report");
      else if (state.tab === "punch") renderPunch();
    });

    state.locationsUnsub = locationsRef().onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => list.push(Object.assign({ id: d.id }, d.data())));
      list.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
      state.locations = list;
      if (state.tab === "clean" && state.sub === "settings") renderCleanGroup();
      else refreshCleanGroup("punch");
      maybeAutoPatrol();
    }, (err) => console.warn("locations listen failed", err));

    watchPatrols(todayKey());
    /* 恢復連線後自動補上離線暫存的打卡 */
    flushPatrolQueue().catch(() => {});
    /* 督勤模組：確保該社區的預設督勤打卡點存在 */
    if (state.mode === "supervise") ensureSuperviseCheckpoint();
  }
  function watchPatrols(dateKey) {
    if (state.patrolsUnsub) { try { state.patrolsUnsub(); } catch {} state.patrolsUnsub = null; }
    state.patrolDate = String(dateKey || todayKey());
    state.patrolsUnsub = patrolsRef().where("dateKey", "==", state.patrolDate).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => list.push(Object.assign({ id: d.id }, d.data())));
      state.patrols = list;
      refreshCleanGroup("punch");
    }, (err) => {
      console.warn("patrols listen failed", err);
      state.patrols = [];
      refreshCleanGroup("punch");
    });
  }
  /* 打卡紀錄：監聽指定日期（預設當日）的打卡單據，以及本人當日的打卡點紀錄 */
  function watchRecordDay(dateKey) {
    if (state.recordUnsub) { try { state.recordUnsub(); } catch {} state.recordUnsub = null; }
    if (state.recordPatrolUnsub) { try { state.recordPatrolUnsub(); } catch {} state.recordPatrolUnsub = null; }
    state.recordDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || "")) ? String(dateKey) : todayKey();
    state.recordDay = null;
    state.recordPatrols = [];
    refreshRecord();
    const uid = String(state.user && state.user.uid || "").trim();
    if (!uid) return;
    state.recordUnsub = checkinsRef().doc(`${uid}_${state.recordDate}`).onSnapshot((doc) => {
      state.recordDay = doc && doc.exists ? (doc.data() || {}) : null;
      refreshRecord();
    }, (err) => {
      console.warn("record day listen failed", err);
      state.recordDay = null;
      refreshRecord();
    });
    if (!state.communityId) return;
    state.recordPatrolUnsub = patrolsRef().where("dateKey", "==", state.recordDate).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => {
        const x = d.data() || {};
        list.push(Object.assign({ id: d.id }, x));
      });
      list.sort((a, b) => (tsToMs(a.createdAt || a.updatedAt) || 0) - (tsToMs(b.createdAt || b.updatedAt) || 0));
      state.recordPatrols = list;
      refreshRecord();
      /* 舊紀錄可能未存執行人姓名，以 uid 反查補齊後再重繪 */
      hydrateRecordUsers(list).then((changed) => { if (changed) refreshRecord(); });
    }, (err) => {
      console.warn("record patrols listen failed", err);
      state.recordPatrols = [];
      refreshRecord();
    });
  }
  /* 班表：監聽指定月份（預設當月）中本人的班別 */
  function watchScheduleMonth() {
    if (state.scheduleUnsub) { try { state.scheduleUnsub(); } catch {} state.scheduleUnsub = null; }
    state.schedule = {};
    if (!/^\d{4}-\d{2}$/.test(String(state.schedMonth || ""))) state.schedMonth = monthKeyOf(new Date());
    if (!state.communityId) { watchScheduleCheckins(); if (state.tab === "record") renderRecord(); return; }
    const uid = String(state.user && state.user.uid || "");
    const mk = state.schedMonth;
    state.scheduleUnsub = schedulesRef().where("month", "==", mk).onSnapshot((snap) => {
      const map = {};
      snap.forEach((d) => {
        const x = d.data() || {};
        const shifts = x.shifts || {};
        const s = shifts[uid];
        if (s) map[String(x.dateKey || d.id)] = String(s);
      });
      state.schedule = map;
      if (state.tab === "record") renderRecord();
    }, (err) => {
      console.warn("schedule month listen failed", err);
      state.schedule = {};
      if (state.tab === "record") renderRecord();
    });
    watchScheduleCheckins();
  }
  /* 班表：監聽指定月份本人的打卡紀錄，用於顯示打卡狀況 */
  function watchScheduleCheckins() {
    if (state.schedCkUnsub) { try { state.schedCkUnsub(); } catch {} state.schedCkUnsub = null; }
    state.schedCheckins = {};
    const uid = String(state.user && state.user.uid || "");
    if (!state.communityId || !uid) return;
    const mk = state.schedMonth;
    state.schedCkUnsub = checkinsRef().where("workDate", ">=", `${mk}-01`).where("workDate", "<=", `${mk}-31`).onSnapshot((snap) => {
      const map = {};
      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.uid || "") !== uid) return;
        map[String(x.workDate || "")] = { inAt: x.inAt || null, outAt: x.outAt || null };
      });
      state.schedCheckins = map;
      if (state.tab === "record") renderRecord();
    }, (err) => {
      console.warn("schedule checkins listen failed", err);
      state.schedCheckins = {};
      if (state.tab === "record") renderRecord();
    });
  }
  function stopSubscriptions() {
    [state.reportsUnsub, state.locationsUnsub, state.checkinUnsub, state.shiftUnsub, state.settingsUnsub, state.recordUnsub, state.recordPatrolUnsub, state.scheduleUnsub, state.schedCkUnsub, state.patrolsUnsub].forEach((u) => { try { u && u(); } catch {} });
    state.reportsUnsub = state.locationsUnsub = state.checkinUnsub = state.shiftUnsub = state.settingsUnsub = state.recordUnsub = state.recordPatrolUnsub = state.scheduleUnsub = state.schedCkUnsub = state.patrolsUnsub = null;
  }

  /* ---------- views ---------- */
  function statusMeta(status) {
    const s = String(status || "pending");
    if (s === "done") return { label: "已完成", cls: "done" };
    if (s === "processing") return { label: "處理中", cls: "" };
    return { label: "待處理", cls: "" };
  }

  /* SVG 圖示 */
  const ICO = {
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
    sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    punchIn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5M15 12H3"/></svg>',
    punchOut: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M14 17l5-5-5-5M19 12H9"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/></svg>',
    calDay: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/><text x="12" y="17" font-size="9" font-weight="900" text-anchor="middle" fill="currentColor" stroke="none">日</text></svg>',
    clockSmall: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    checkSq: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 12l3 3 5-6"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  };

  function renderPunch() {
    const c = state.todayCheckin || {};
    const inAt = c.inAt || null;
    const outAt = c.outAt || null;
    const onDuty = !!inAt && !outAt;
    const statusCls = onDuty ? "" : (outAt ? "out" : "idle");
    const bigChar = onDuty ? "上" : (outAt ? "下" : "休");
    const statusText = onDuty ? "上班中" : (outAt ? "已下班" : "尚未打卡");
    const nextType = onDuty ? "out" : "in";
    const inLabel = "上班打卡";
    const outLabel = "下班打卡";
    const btnLabel = onDuty ? outLabel : (outAt ? "重新" + inLabel : inLabel);
    const btnIcon = onDuty ? ICO.punchOut : ICO.punchIn;

    const shift = state.todayShift || "未排班";
    const cat = String((state.profile && (state.profile.category || state.profile.role)) || "清潔").trim();
    const mod = window.NwWorkerDuty;
    const duty = mod && mod.utils && typeof mod.utils.mergedDuty === "function"
      ? mod.utils.mergedDuty(state.dutySettings)
      : (mod && mod.DEFAULT_DUTY) || {};
    const ev = (mod && mod.utils && typeof mod.utils.evalAttendance === "function")
      ? mod.utils.evalAttendance(duty, cat, state.todayShift || "", c, {
        dateKey: todayKey(), hasShift: !!state.todayShift, handovered: false,
      })
      : null;
    const flags = ev ? ev.flags : [];
    const winTxt = ev && ev.win.start && ev.win.end ? `${ev.win.start} ~ ${ev.win.end}` : "—";
    const pendingReports = state.reports.filter((r) => String(r.status || "pending") !== "done");
    const pendingN = pendingReports.length;

    el.body.innerHTML = `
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
            <div class="wc-hero-clock-badge">${ICO.clock}<span id="wcClock">--:--:--</span></div>
          </div>
        </div>
        <div class="wc-hero-punch">
          <div class="box in"><span class="ico">${ICO.sun}</span><span class="t"><span class="k">${esc(inLabel)}</span><span class="v">${fmtTime(inAt)}</span></span></div>
          <div class="box"><span class="ico">${ICO.moon}</span><span class="t"><span class="k">${esc(outLabel)}</span><span class="v">${fmtTime(outAt)}</span></span></div>
        </div>
        ${flags.length ? `<div class="wc-hero-flags">${flags.map((f) => `<span class="wc-flag${f.indexOf("加班") === 0 ? " ot" : ""}">${esc(f)}</span>`).join("")}</div>` : ""}
        <button class="wc-punch ${onDuty ? "out" : ""}" type="button" id="btnPunch">${btnIcon}<span>${btnLabel}</span></button>
      </section>

      <section class="wc-card wc-stat">
        <div class="wc-stat-hd">
          <div class="t">${ICO.chart}本月出勤統計</div>
          <div class="m">${ICO.cal}<span>${esc(monthKeyOf(new Date()))}</span>▾</div>
        </div>
        <div class="wc-stat-bd">
          <div class="wc-info">
            <div class="r"><span class="ico">${ICO.clockSmall}</span><span class="k">班別時間</span><span class="v">${esc(winTxt)}</span></div>
          </div>
        </div>
      </section>

      <section class="wc-card wc-notice">
        <div class="wc-notice-hd">
          <div class="t">${ICO.bell}通知</div>
          ${pendingN ? `<span class="wc-tag" style="background:rgba(211,47,47,.15);color:var(--wc-red-dark);border:1px solid rgba(211,47,47,.25);font-size:12px;font-weight:900;padding:3px 10px;border-radius:999px;">${pendingN} 件</span>` : ""}
        </div>
        <div class="wc-notice-bd">
          ${pendingN ? `
            <div style="margin-bottom:6px;">
              <div style="font-size:13px;font-weight:900;color:var(--wc-ink);">待處理通報</div>
              <div style="font-size:11px;color:var(--wc-muted);font-weight:700;margin-top:1px;">住戶回報的清潔需求</div>
            </div>
            ${renderReportItems(pendingReports, true)}
          ` : `<div class="wc-notice-empty">尚無通知</div>`}
        </div>
      </section>
    `;

    const btn = document.getElementById("btnPunch");
    if (btn) btn.onclick = () => doPunch(nextType, btn);
    startClock();
  }

  function pendingCount() {
    return state.reports.filter((r) => String(r.status || "pending") !== "done").length;
  }

  // 通報人顯示：社區後台帳號顯示「角色名稱 + 姓名」；住戶端通報顯示「戶號」。
  const reporterRoleCache = Object.create(null);
  function isStaffReport(r) {
    return String((r && r.source) || "") === "admin" || !!String((r && r.reporterRole) || "").trim();
  }
  function reporterRoleOf(r) {
    const uid = String((r && r.reporterUid) || "").trim();
    if (!uid) return "";
    if (Object.prototype.hasOwnProperty.call(reporterRoleCache, uid)) return reporterRoleCache[uid];
    reporterRoleCache[uid] = "";
    db.collection("users").doc(uid).get().then((snap) => {
      const d = snap && snap.exists ? (snap.data() || {}) : {};
      const role = String(d.category || d.role || "").trim();
      reporterRoleCache[uid] = role;
      if (role) {
        if (state.tab === "clean") refreshCleanGroup();
        else if (state.tab === "punch") renderPunch();
      }
    }).catch(() => {});
    return "";
  }
  function reporterDisplay(r) {
    const name = String((r && r.reporterName) || "").trim();
    const house = String((r && r.reporterHouseNo) || "").trim();
    if (isStaffReport(r)) {
      const role = String((r && r.reporterRole) || "").trim() || reporterRoleOf(r) || "管理室";
      return [role, name].filter(Boolean).join(" ");
    }
    const parts = [];
    if (house) parts.push(`戶號 ${house}`);
    if (name) parts.push(name);
    return parts.join("　");
  }

  // 指派人員顯示：查詢 Firebase 取得角色名稱，顯示「角色 + 姓名」
  const assigneeRoleCache = Object.create(null);
  function assigneeRoleOf(r) {
    const uid = String((r && r.assigneeUid) || "").trim();
    if (!uid) return "";
    if (Object.prototype.hasOwnProperty.call(assigneeRoleCache, uid)) return assigneeRoleCache[uid];
    assigneeRoleCache[uid] = "";
    db.collection("users").doc(uid).get().then((snap) => {
      const d = snap && snap.exists ? (snap.data() || {}) : {};
      const role = String(d.category || d.role || "").trim();
      assigneeRoleCache[uid] = role;
      if (role) {
        if (state.tab === "clean") refreshCleanGroup();
        else if (state.tab === "punch") renderPunch();
      }
    }).catch(() => {});
    return "";
  }
  function assigneeDisplay(r) {
    const name = String((r && r.assigneeName) || "").trim();
    if (!name) return "未指派";
    const role = String((r && r.assigneeRole) || "").trim() || assigneeRoleOf(r);
    return role ? `${role} ${name}` : name;
  }

  function renderReportItems(list, compact) {
    if (!list || !list.length) return `<div class="wc-empty">目前沒有通報</div>`;
    return `<div class="wc-list">${list.map((r) => {
      const meta = statusMeta(r.status);
      return `
        <div class="wc-item" data-report-id="${esc(r.id)}">
          <div class="row1">
            <div class="loc">${esc(r.locationName || r.location || "未指定位置")}</div>
            <span class="wc-tag ${meta.cls}">${meta.label}</span>
          </div>
          ${r.note ? `<div class="note">${esc(r.note)}</div>` : ""}
          <div class="who">通報人員：${esc(reporterDisplay(r))}</div>
          <div class="who">指派人員：${esc(assigneeDisplay(r))}</div>
          <div class="time">${esc(fmtDateTime(r.createdAt))}${r.handledByName ? `　· 由 ${esc(r.handledByName)} 完成` : ""}</div>
          ${compact ? "" : (String(r.status || "pending") === "done" ? "" : `<button class="wc-btn-sm" type="button" data-done="${esc(r.id)}">標記完成</button>`)}
        </div>`;
    }).join("")}</div>`;
  }

  /* 清潔／打卡子分頁：內容容器（由 renderCleanGroup 設定） */
  let cleanPaneEl = null;
  function cleanHost() {
    if (cleanPaneEl && document.body.contains(cleanPaneEl)) return cleanPaneEl;
    return cleanRoot();
  }
  /* 清潔群的渲染根節點：內嵌時為宿主的容器，否則為本頁的 #wcBody */
  function cleanRoot() {
    return (embedRoot && document.body.contains(embedRoot)) ? embedRoot : el.body;
  }

  /* 打卡＋通報＋紀錄＋設定：四個子分頁（督勤模組僅有打卡＋紀錄＋設定） */
  function renderCleanGroup() {
    const root = cleanRoot();
    const label = esc(modeLabel());
    const allSubs = [
      { key: "punch", label: "打卡" },
      { key: "report", label },
      { key: "record", label: "紀錄" },
      { key: "settings", label: "設定" },
    ].filter((s) => hasReportTab() || s.key !== "report");
    const subs = allSubs.filter((s) => subEnabled(s.key));
    if (!subs.some((s) => s.key === state.sub)) state.sub = subs.length ? subs[0].key : "";
    root.innerHTML = `
      <div class="wc-subtabs wc-subtabs-fixed" role="tablist" aria-label="${label}子分頁">
        ${subs.map((s) => `<button class="wc-subtab" type="button" role="tab" data-clean-sub="${s.key}"${state.sub === s.key ? ' aria-current="page"' : ""}>${s.label}</button>`).join("")}
      </div>
      <div id="wcCleanPane"></div>
    `;
    root.querySelectorAll("[data-clean-sub]").forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute("data-clean-sub");
        if (k === state.sub) return;
        state.sub = k;
        /* 「紀錄」需監聽選定日期的打卡單據，由 watchRecordDay 觸發重繪 */
        if (k === "record") { watchRecordDay(state.recordDate || todayKey()); return; }
        renderCleanGroup();
      };
    });
    cleanPaneEl = root.querySelector("#wcCleanPane");
    if (state.sub === "record") renderCheckinPane(cleanPaneEl);
    else if (state.sub === "settings") renderSettings();
    else if (state.sub === "report") renderReports();
    else if (state.sub === "punch") renderPatrol();
    else cleanPaneEl.innerHTML = `<div class="wc-empty">此分類未開放任何分頁，請聯絡社區管理員。</div>`;
  }

  /* 資料更新時僅重繪目前顯示的子分頁 */
  function refreshCleanGroup(sub) {
    if (state.tab !== "clean") return;
    if (sub && state.sub !== sub) return;
    renderCleanGroup();
  }

  /* 打卡紀錄資料更新時：重繪獨立「紀錄」分頁，或清潔群的「紀錄」子分頁 */
  function refreshRecord() {
    if (state.tab === "record") renderRecord();
    else if (state.tab === "clean" && state.sub === "record") renderCleanGroup();
  }

  /* 通報清單（清潔模組＝社區後台「清潔通報」；巡邏模組＝社區後台「巡邏通報」） */
  function renderReports() {
    const root = cleanHost();
    const today = todayKey();
    const dayKey = state.reportDate || today;
    /* 以日期為頁面單位：先取出選定日期的通報 */
    const dayList = state.reports.filter((r) => {
      const k = dateKeyOfTs(r.createdAt);
      return k === dayKey || (!k && dayKey === today);
    });
    const pending = dayList.filter((r) => String(r.status || "pending") === "pending");
    const processing = dayList.filter((r) => String(r.status) === "processing");
    const done = dayList.filter((r) => String(r.status) === "done");
    const chip = (k, label, n) => `<button class="wc-btn-sm" type="button" data-clean-filter="${k}" style="${state.reportFilter === k ? "border-color:var(--wc-red);color:var(--wc-red-dark);font-weight:900;" : ""}">${label} ${n}</button>`;

    let list = dayList;
    if (state.reportFilter === "pending") list = pending;
    else if (state.reportFilter === "processing") list = processing;
    else if (state.reportFilter === "done") list = done;

    const isToday = dayKey === today;
    const dateLabel = `${fmtDateKey(dayKey)}${isToday ? "（今天）" : ""}`;
    const nextBtn = isToday
      ? `<button class="wc-btn-sm" type="button" disabled style="opacity:.45;">後一日 ▶</button>`
      : `<button class="wc-btn-sm" type="button" data-clean-date="1">後一日 ▶</button>`;

    root.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div>
            <h2>${esc(modeLabel())}任務</h2>
            <p>接收住戶通報並回報完成</p>
          </div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
          <button class="wc-btn-sm" type="button" data-clean-date="-1">◀ 前一日</button>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:center;">
            <button class="wc-btn-sm" type="button" data-clean-picker="1" style="border-color:var(--wc-red);color:var(--wc-red-dark);font-weight:900;">${esc(dateLabel)} ▾</button>
            ${isToday ? "" : `<button class="wc-btn-sm" type="button" data-clean-today="1">回到今日</button>`}
          </div>
          ${nextBtn}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px;">
          ${chip("all", "全部", dayList.length)}
          ${chip("pending", "待處理", pending.length)}
          ${chip("processing", "處理中", processing.length)}
          ${chip("done", "已完成", done.length)}
        </div>
      </section>
      <section class="wc-card">
        ${renderReportItems(list, false)}
      </section>
    `;

    root.querySelectorAll("[data-clean-filter]").forEach((b) => {
      b.onclick = () => { state.reportFilter = b.getAttribute("data-clean-filter"); renderReports(); };
    });
    root.querySelectorAll("[data-clean-date]").forEach((b) => {
      b.onclick = () => shiftReportDate(Number(b.getAttribute("data-clean-date")) || 0);
    });
    const todayBtn = root.querySelector("[data-clean-today]");
    if (todayBtn) todayBtn.onclick = () => { state.reportDate = todayKey(); renderReports(); };
    const picker = root.querySelector("[data-clean-picker]");
    if (picker) picker.onclick = () => openDatePicker({
      marks: new Set(state.reports.map((r) => dateKeyOfTs(r.createdAt)).filter(Boolean)),
      date: state.reportDate || today,
      setDate: (k) => { state.reportDate = k; },
      rerender: renderReports,
    });
    root.querySelectorAll("[data-done]").forEach((b) => {
      b.onclick = () => markReportDone(b.getAttribute("data-done"), b);
    });
  }

  /* 切換通報的日期頁（不超過今日） */
  function shiftReportDate(delta) {
    if (!delta) return;
    const today = todayKey();
    const base = state.reportDate || today;
    const parts = String(base).split("-").map((x) => Number(x));
    const d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    d.setDate(d.getDate() + delta);
    const next = todayKey(d);
    state.reportDate = next > today ? today : next;
    renderReports();
  }

  /* 日期選擇彈窗：月曆標記有紀錄的日期，點選即跳至該日
     opts: { marks:Set, date:string, setDate(fn), rerender(fn) } */
  function openDatePicker(opts) {
    const o = opts || {};
    const today = todayKey();
    const marks = o.marks instanceof Set ? o.marks : new Set();
    let cur = o.date || today;
    let curMonth = cur.slice(0, 7);

    const wrap = document.createElement("div");
    wrap.id = "wcDateWrap";
    wrap.style.cssText = "position:fixed;inset:0;z-index:99996;background:rgba(17,24,39,.55);display:flex;align-items:center;justify-content:center;padding:20px;";
    wrap.innerHTML = `<div id="wcDateCard" style="width:100%;max-width:360px;background:#fff;border-radius:18px;box-shadow:0 18px 44px rgba(17,24,39,.32);overflow:hidden;"></div>`;
    document.body.appendChild(wrap);

    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });

    const card = document.getElementById("wcDateCard");

    const renderCal = () => {
      const parts = curMonth.split("-").map((x) => Number(x));
      const y = parts[0], m = parts[1];
      const startDow = new Date(y, m - 1, 1).getDay();
      const daysIn = new Date(y, m, 0).getDate();
      const canNext = curMonth < today.slice(0, 7);

      let cells = "";
      for (let i = 0; i < startDow; i++) cells += `<div></div>`;
      for (let d = 1; d <= daysIn; d++) {
        const key = `${y}-${pad2(m)}-${pad2(d)}`;
        const isFuture = key > today;
        const hasRec = marks.has(key);
        const isSel = key === cur;
        const isTod = key === today;
        /* 沒有紀錄的日期不可點選 */
        const disabled = isFuture || !hasRec;
        const bg = isSel ? "#d32f2f" : (hasRec ? "#fee2e2" : "#f3f4f6");
        const fg = isSel ? "#fff" : (disabled ? "#cbd5e1" : "#b91c1c");
        const ring = isTod && !isSel ? "box-shadow:inset 0 0 0 2px rgba(211,47,47,.5);" : "";
        const dot = hasRec && !isSel ? `<span style="display:block;width:5px;height:5px;border-radius:50%;background:#d32f2f;margin:2px auto 0;"></span>` : "";
        cells += `<button type="button" data-day="${key}" ${disabled ? "disabled" : ""} style="height:38px;border:0;background:${bg};color:${fg};border-radius:10px;font-size:14px;font-weight:${hasRec || isSel ? 900 : 700};cursor:${disabled ? "not-allowed" : "pointer"};${ring}">${d}${dot}</button>`;
      }

      const nextBtn = canNext
        ? `<button type="button" data-nv="1" style="border:1px solid var(--wc-line);background:#fff;border-radius:10px;width:36px;height:36px;font-size:16px;font-weight:900;cursor:pointer;">›</button>`
        : `<button type="button" disabled style="border:1px solid var(--wc-line);background:#fff;border-radius:10px;width:36px;height:36px;font-size:16px;font-weight:900;opacity:.4;cursor:not-allowed;">›</button>`;

      card.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 14px 10px;">
          <button type="button" data-nv="-1" style="border:1px solid var(--wc-line);background:#fff;border-radius:10px;width:36px;height:36px;font-size:16px;font-weight:900;cursor:pointer;">‹</button>
          <div style="font-size:16px;font-weight:900;">${y} 年 ${m} 月</div>
          ${nextBtn}
        </div>
        <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;padding:0 12px 6px;color:var(--wc-muted);font-size:13px;font-weight:900;text-align:center;">
          ${["日", "一", "二", "三", "四", "五", "六"].map((w) => `<div>${w}</div>`).join("")}
        </div>
        <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;padding:0 12px 12px;">
          ${cells}
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px 14px;border-top:1px solid var(--wc-line);">
          <span style="font-size:14px;color:var(--wc-muted);font-weight:700;">● 僅有紀錄的日期可點選</span>
          <div style="display:flex;gap:8px;">
            <button type="button" data-today="1" style="border:1px solid var(--wc-line);background:#fff;border-radius:10px;padding:8px 12px;font-size:15px;font-weight:900;cursor:pointer;">今天</button>
            <button type="button" data-close="1" style="border:0;background:#d32f2f;color:#fff;border-radius:10px;padding:8px 14px;font-size:15px;font-weight:900;cursor:pointer;">關閉</button>
          </div>
        </div>
      `;

      card.querySelectorAll("[data-nv]").forEach((b) => {
        b.onclick = () => {
          const del = Number(b.getAttribute("data-nv")) || 0;
          const p = curMonth.split("-").map((x) => Number(x));
          const nd = new Date(p[0], p[1] - 1 + del, 1);
          const nm = `${nd.getFullYear()}-${pad2(nd.getMonth() + 1)}`;
          if (nm > today.slice(0, 7)) return;
          curMonth = nm;
          renderCal();
        };
      });
      card.querySelectorAll("[data-day]").forEach((b) => {
        b.onclick = () => {
          if (b.disabled) return;
          if (typeof o.setDate === "function") o.setDate(b.getAttribute("data-day"));
          close();
          if (typeof o.rerender === "function") o.rerender();
        };
      });
      const tb = card.querySelector("[data-today]");
      if (tb) tb.onclick = () => {
        if (typeof o.setDate === "function") o.setDate(today);
        close();
        if (typeof o.rerender === "function") o.rerender();
      };
      const cb = card.querySelector("[data-close]");
      if (cb) cb.onclick = close;
    };

    renderCal();
  }

  function patrolItem(loc) {
    const done = patrolDone(loc.id);
    const rec = state.patrols.find((p) => String(p.locationId || "") === String(loc.id)) || null;
    const hl = state.highlightPatrolId === String(loc.id);
    return `
      <div class="wc-item" style="${hl ? "border-color:var(--wc-red);box-shadow:0 0 0 2px rgba(211,47,47,.18);" : ""}">
        <div class="row1">
          <div class="loc">${esc(loc.name || "未命名")}${loc.zone ? `<span style="font-size:14px;color:var(--wc-muted);font-weight:800;margin-left:6px;">${esc(loc.zone)}</span>` : ""}</div>
          <span class="wc-tag ${done ? "done" : ""}">${done ? "已完成" : "待打卡"}</span>
        </div>
        ${loc.note ? `<div class="note">${esc(loc.note)}</div>` : ""}
        ${done && rec ? `<div class="time">${esc(fmtDateTime(rec.updatedAt || rec.createdAt))}${rec.name ? `　· ${esc(rec.name)}` : ""}</div>` : ""}
        ${done ? `<button class="wc-btn-sm danger" type="button" data-patrol-done="${esc(loc.id)}" data-mark="0">取消完成</button>` : ""}
      </div>`;
  }

  function renderPatrol() {
    const root = cleanHost();
    const locs = patrolLocs();
    const total = locs.length;
    const doneCount = locs.filter((l) => patrolDone(l.id)).length;
    const pct = total ? Math.round((doneCount / total) * 100) : 0;
    const pendCount = loadPatrolQueue().filter((x) => x.dateKey === (state.patrolDate || todayKey())).length;

    root.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div>
            <h2>${esc(modeLabel())}今日打卡</h2>
            <p>${esc(fmtDateKey(todayKey()))}　打卡點打卡</p>
          </div>
          <span class="wc-tag ${total && doneCount >= total ? "done" : ""}">${doneCount}/${total}</span>
        </div>
        <div style="height:10px;border-radius:999px;background:#eef0f3;overflow:hidden;">
          <div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--wc-red),var(--wc-red-dark));transition:width .25s ease;"></div>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:800;color:var(--wc-muted);margin-top:8px;">
          <span>打卡完成率</span><span>${pct}%</span>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;">
          <button class="wc-btn primary" type="button" id="btnScanPatrol" style="flex:1 1 0;min-width:0;">掃描 QR code</button>
          <button class="wc-btn" type="button" id="btnNfcPatrol" style="flex:1 1 0;min-width:0;">NFC 感應</button>
        </div>
        <div style="font-size:14px;color:var(--wc-muted);font-weight:700;margin-top:8px;text-align:center;">QR code 與 NFC 標籤內容相同，擇一使用即可</div>
        ${pendCount ? `
        <div style="margin-top:10px;padding:10px 12px;border-radius:12px;background:#fff7ed;border:1px solid #fdba74;color:#9a3412;font-size:14px;font-weight:800;display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <span>待上傳 ${pendCount} 筆（連線恢復後自動同步）</span>
          <button type="button" id="btnFlushPatrol" style="border:0;background:#ea580c;color:#fff;border-radius:10px;padding:7px 12px;font-size:14px;font-weight:900;cursor:pointer;">立即同步</button>
        </div>` : ""}
      </section>

      <section class="wc-card">
        <div class="hd">
          <div><h2>${esc(modeLabel())}打卡清單</h2><p>須掃描 QR code 或感應 NFC 才能完成打卡</p></div>
        </div>
        ${locs.length ? `<div class="wc-list">${locs.map(patrolItem).join("")}</div>` : `<div class="wc-empty">尚未設定${esc(modeLabel())}點，請聯絡社區管理員。</div>`}
      </section>
    `;

    const scan = document.getElementById("btnScanPatrol");
    if (scan) scan.onclick = () => openScanModal();
    const nfc = document.getElementById("btnNfcPatrol");
    if (nfc) nfc.onclick = () => startNfcScan();
    const flush = document.getElementById("btnFlushPatrol");
    if (flush) flush.onclick = () => { flushPatrolQueue(); };
    /* 未完成的巡邏點只能透過掃描 QR code 或 NFC 完成，無法直接標記 */
    root.querySelectorAll("[data-patrol-done]").forEach((b) => {
      b.onclick = () => {
        const id = b.getAttribute("data-patrol-done");
        const mark = b.getAttribute("data-mark") === "1";
        togglePatrolDone(id, mark, "worker", b);
      };
    });
  }

  /* 打卡紀錄：本月出勤明細 */
  function recordRow(c) {
    const x = c || {};
    const done = !!(x.inAt && x.outAt);
    const tag = done ? "已完成" : (x.inAt ? "上班中" : "未完成");
    const status = String(x.status || "");
    const flags = [];
    if (Number(x.lateMin) > 0) flags.push(`遲到 ${Number(x.lateMin)} 分`);
    if (Number(x.earlyMin) > 0) flags.push(`早退 ${Number(x.earlyMin)} 分`);
    if (status === "noHandover") flags.push("未交接");
    if (status === "noIn") flags.push("未打上班");
    if (status === "absent") flags.push("曠職");
    const extras = [];
    if (Number(x.otMin) > 0) extras.push(`加班 ${Number(x.otMin)} 分`);
    if (done && x.workMin != null) extras.push(`工時 ${(Number(x.workMin) / 60).toFixed(1)} 小時`);
    const all = flags.concat(extras);
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(fmtDateKey(x.workDate))}</div>
          <span class="wc-tag ${done && !flags.length ? "done" : ""}">${tag}</span>
        </div>
        <div class="time">上班 ${esc(fmtTime(x.inAt))}　·　下班 ${esc(fmtTime(x.outAt))}</div>
        ${all.length ? `<div class="wc-hero-flags">${all.map((f) => `<span class="wc-flag${f.indexOf("加班") === 0 ? " ot" : ""}">${esc(f)}</span>`).join("")}</div>` : ""}
      </div>`;
  }

  /* 打卡點紀錄：清潔重點的勾選圖示（已勾選為綠色打勾、未勾選為紅色 X） */
  const IC_PT_OK = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style="flex:0 0 auto;"><path d="M20 6.5L9.2 17.3 4 12.1" fill="none" stroke="#16a34a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const IC_PT_NO = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style="flex:0 0 auto;"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="#dc2626" stroke-width="3.2" stroke-linecap="round"/></svg>';

  /* 該打卡點設定的全部清潔重點，並標示本筆紀錄是否已勾選 */
  function patrolPoints(p) {
    const rec = Array.isArray(p.points) ? p.points.map((s) => String(s || "").trim()).filter(Boolean) : [];
    let all = Array.isArray(p.allPoints) ? p.allPoints.map((s) => String(s || "").trim()).filter(Boolean) : [];
    if (!all.length) {
      const loc = state.locations.find((l) => String(l.id || "") === String(p.locationId || "")) || null;
      if (loc) all = pointsOf(loc);
    }
    if (!all.length) all = rec.slice();
    rec.forEach((x) => { if (all.indexOf(x) < 0) all.push(x); });
    return all.map((x) => ({ name: x, on: rec.indexOf(x) >= 0 }));
  }

  /* 打卡點紀錄（本人當日完成的打卡點）：點位、時間、清潔重點與照片 */
  function patrolRecordRow(p, idx) {
    const x = p || {};
    let name = String(x.locationName || "").trim();
    let zone = String(x.zone || "").trim();
    if (!name) {
      const loc = state.locations.find((l) => String(l.id || "") === String(x.locationId || "")) || null;
      name = loc ? String(loc.name || "") : "";
      if (!zone && loc) zone = String(loc.zone || "");
    }
    const pts = patrolPoints(x);
    const ts = x.updatedAt || x.createdAt || null;
    const photo = String(x.photo || "");
    const who = patrolWho(x);
    return `
      <div class="wc-item wc-rec">
        <div class="row1">
          <div class="loc">${esc(name || "打卡點")}${zone ? `<span class="zone">${esc(zone)}</span>` : ""}</div>
          <div class="meta">
            <span class="wc-tag done">已完成</span>
            ${photo ? `<button type="button" class="wc-photo-btn" data-pc-photo="${Number(idx) || 0}" aria-label="查看清潔照片" title="查看清潔照片"><img src="${esc(photo)}" alt="清潔照片" /></button>` : ""}
          </div>
        </div>
        <div class="time">${esc(fmtDateTime(ts))}${who ? `<span class="who">執行人：${esc(who)}</span>` : ""}</div>
        ${pts.length ? `<div class="note">清潔重點${pts.map((l) => `<div class="pt ${l.on ? "on" : "off"}">${l.on ? IC_PT_OK : IC_PT_NO}<span>${esc(l.name)}</span></div>`).join("")}</div>` : ""}
      </div>`;
  }

  /* 清潔照片：小圖示按下後以彈跳視窗顯示原圖 */
  function openPhotoViewer(src) {
    const s = String(src || "");
    if (!s) return;
    const old = document.getElementById("wcPhotoView");
    if (old && old.parentNode) old.parentNode.removeChild(old);
    const wrap = document.createElement("div");
    wrap.id = "wcPhotoView";
    wrap.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(17,24,39,.82);display:flex;align-items:center;justify-content:center;padding:18px;";
    wrap.innerHTML = `<button type="button" class="wc-photo-close" aria-label="關閉" title="關閉">×</button><img src="${esc(s)}" alt="清潔照片" style="max-width:100%;max-height:86dvh;border-radius:14px;display:block;box-shadow:0 12px 40px rgba(0,0,0,.45);" />`;
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", close);
    const xb = wrap.querySelector(".wc-photo-close");
    if (xb) xb.addEventListener("click", (e) => { e.stopPropagation(); close(); });
    document.body.appendChild(wrap);
  }

  function shiftDateKey(key, delta) {
    const p = String(key || "").split("-").map((x) => Number(x));
    const d = new Date(p[0], (p[1] || 1) - 1, p[2] || 1);
    d.setDate(d.getDate() + Number(delta || 0));
    return todayKey(d);
  }

  function renderRecord() {
    const subs = [
      { key: "checkin", label: "打卡" },
      { key: "schedule", label: "班表" },
    ].filter((s) => recSubEnabled(s.key));
    if (!subs.some((s) => s.key === state.recSub)) state.recSub = subs.length ? subs[0].key : "";
    el.body.innerHTML = `
      <div class="wc-subtabs wc-subtabs-fixed" role="tablist" aria-label="紀錄子分頁">
        ${subs.map((s) => `<button class="wc-subtab" type="button" role="tab" data-wc-recsub="${s.key}"${state.recSub === s.key ? ' aria-current="page"' : ""}>${s.label}</button>`).join("")}
      </div>
      <div id="wcRecPane"></div>
    `;
    el.body.querySelectorAll("[data-wc-recsub]").forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute("data-wc-recsub");
        if (k === state.recSub) return;
        state.recSub = k;
        renderRecord();
      };
    });
    const pane = el.body.querySelector("#wcRecPane");
    if (!pane) return;
    if (!subs.length) {
      pane.innerHTML = `<section class="wc-card"><div class="wc-empty">此分類未開放任何子分頁，請聯絡社區管理員。</div></section>`;
      return;
    }
    if (state.recSub === "schedule") {
      const mod = window.NwWorkerDuty;
      const merged = mod && mod.utils && typeof mod.utils.mergedDuty === "function" ? mod.utils.mergedDuty(state.dutySettings) : state.dutySettings;
      state.schedView = state.schedView === "cal" ? "cal" : "list";
      if (!/^\d{4}-\d{2}$/.test(String(state.schedMonth || ""))) state.schedMonth = monthKeyOf(new Date());
      pane.innerHTML = mod && typeof mod.scheduleCardHtml === "function"
        ? mod.scheduleCardHtml({ schedule: state.schedule, duty: merged, schedMonth: state.schedMonth, schedView: state.schedView, schedCheckins: state.schedCheckins })
        : `<section class="wc-card"><div class="wc-empty">勤務模組載入失敗，請重新整理。</div></section>`;
      if (mod && typeof mod.bindScheduleCard === "function") {
        mod.bindScheduleCard(pane, { schedule: state.schedule, duty: merged, schedMonth: state.schedMonth, schedView: state.schedView }, dutyCtx(), {
          onMonth: (mk) => { state.schedMonth = mk; watchScheduleMonth(); renderRecord(); },
          onView: (v) => { state.schedView = v; renderRecord(); },
        });
      }
      return;
    }
    renderCheckinPane(pane);
  }

  function renderCheckinPane(root) {
    const key = state.recordDate || todayKey();
    const today = todayKey();
    const day = state.recordDay || null;
    const has = !!(day && (day.inAt || day.outAt));
    const recPatrols = Array.isArray(state.recordPatrols) ? state.recordPatrols : [];
    const locTotal = Array.isArray(state.locations) ? state.locations.length : 0;
    root.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div><h2>${esc(modeLabel())}打卡紀錄</h2></div>
          <div class="wc-recops">
            <button class="wc-btn-sm" type="button" id="wcRecExport">匯出PDF</button>
            <button class="wc-btn-sm" type="button" id="wcRecShare">分享</button>
          </div>
        </div>
        <div class="wc-field">
          <label>日期</label>
          <div class="wc-datebar">
            <button type="button" class="wc-date-arrow" id="wcRecPrev" aria-label="前一日">‹</button>
            <button type="button" class="wc-date-view" id="wcRecDateBtn" aria-label="選擇日期">${esc(key)}</button>
            <button type="button" class="wc-date-arrow" id="wcRecNext" aria-label="後一日"${key >= today ? " hidden" : ""}>›</button>
          </div>
        </div>
        ${has ? `<div class="wc-list">${recordRow(day)}</div>` : ""}
        ${recPatrols.length ? `
        <div class="hd" style="margin-top:14px;margin-bottom:8px;">
          <div><h2>${esc(modeLabel())}打卡點紀錄</h2><p>社區當日完成的打卡點</p></div>
          <span class="wc-tag done">${recPatrols.length} / ${locTotal}</span>
        </div>
        <div class="wc-list">${recPatrols.map(patrolRecordRow).join("")}</div>` : ""}
        ${!has && !recPatrols.length ? `<div class="wc-empty">此日期尚無打卡紀錄。</div>` : ""}
      </section>
    `;
    const prev = root.querySelector("#wcRecPrev");
    if (prev) prev.onclick = () => watchRecordDay(shiftDateKey(key, -1));
    const next = root.querySelector("#wcRecNext");
    if (next) next.onclick = () => { const k = shiftDateKey(key, 1); watchRecordDay(k > today ? today : k); };
    const view = root.querySelector("#wcRecDateBtn");
    if (view) view.onclick = () => openRecordDatePicker();
    const exp = root.querySelector("#wcRecExport");
    if (exp) exp.onclick = () => openRecordExport();
    const shr = root.querySelector("#wcRecShare");
    if (shr) shr.onclick = () => openRecordShare();
    /* 清潔照片小圖示：按下彈窗顯示原圖 */
    root.querySelectorAll("[data-pc-photo]").forEach((b) => {
      b.onclick = () => {
        const rec = recPatrols[Number(b.getAttribute("data-pc-photo")) || 0];
        if (rec) openPhotoViewer(rec.photo);
      };
    });
  }

  /* 打卡紀錄日期選擇：只列出有打卡紀錄的日期，且不顯示今日之後 */
  function openRecordDatePicker() {
    const today = todayKey();
    const selected = state.recordDate || today;
    const marks = state.calMarks || (state.calMarks = {});
    let month = selected.slice(0, 7);

    const wrap = document.createElement("div");
    wrap.className = "wc-datewrap";
    wrap.innerHTML = `<div class="wc-datecard"><div class="wc-dateloading">載入中…</div></div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    const card = wrap.querySelector(".wc-datecard");

    const marksOf = (mk) => (marks[mk] instanceof Set
      ? Promise.resolve(marks[mk])
      : loadRecordMarks(mk).then((set) => { marks[mk] = set; return set; }));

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
        const bg = isSel ? "#d32f2f" : (hasRec ? "#fee2e2" : "#f3f4f6");
        const fg = isSel ? "#fff" : (hasRec ? "#b91c1c" : "#cbd5e1");
        const ring = isTod && !isSel ? "box-shadow:inset 0 0 0 2px rgba(211,47,47,.5);" : "";
        const dot = hasRec && !isSel ? `<span style="display:block;width:5px;height:5px;border-radius:50%;background:#d32f2f;margin:2px auto 0;"></span>` : "";
        cells += `<button type="button" data-day="${dayKey}"${hasRec ? "" : " disabled"} style="height:40px;border:0;background:${bg};color:${fg};border-radius:10px;font-size:15px;font-weight:${hasRec || isSel ? 900 : 700};cursor:${hasRec ? "pointer" : "not-allowed"};${ring}">${d}${dot}</button>`;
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
          <span>● 僅有打卡紀錄的日期可點選</span>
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
          marksOf(nm).then((s) => { if (wrap.parentNode) paint(s); });
        };
      });
      card.querySelectorAll("[data-day]").forEach((b) => {
        b.onclick = () => { if (b.disabled) return; close(); watchRecordDay(b.getAttribute("data-day")); };
      });
      const tb = card.querySelector("[data-today]");
      if (tb) tb.onclick = () => { close(); watchRecordDay(today); };
      const cb = card.querySelector("[data-close]");
      if (cb) cb.onclick = close;
    };

    marksOf(month).then((set) => { if (wrap.parentNode) paint(set); });
  }

  function loadRecordMarks(mk) {
    const uid = String(state.user && state.user.uid || "").trim();
    if (!uid) return Promise.resolve(new Set());
    return checkinsRef().where("workDate", ">=", `${mk}-01`).where("workDate", "<=", `${mk}-31`).get()
      .then((snap) => {
        const set = new Set();
        snap.forEach((d) => {
          const x = d.data() || {};
          if (String(x.uid || "") === uid) set.add(String(x.workDate || ""));
        });
        return set;
      })
      .catch((err) => { console.warn("record marks failed", err); return new Set(); });
  }

  /* ---------- 打卡紀錄：匯出 PDF／分享 ---------- */
  function tsToMs(ts) {
    if (ts == null) return null;
    if (typeof ts === "number") return ts;
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (typeof ts.toDate === "function") { const d = ts.toDate(); return d && !isNaN(d.getTime()) ? d.getTime() : null; }
    const d = new Date(ts);
    return isNaN(d.getTime()) ? null : d.getTime();
  }
  function fmtMsTime(ms) {
    if (ms == null) return "--:--";
    const d = new Date(ms);
    if (isNaN(d.getTime())) return "--:--";
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function recordFlagsText(x) {
    const y = x || {};
    const out = [];
    const status = String(y.status || "");
    if (Number(y.lateMin) > 0) out.push(`遲到 ${Number(y.lateMin)} 分`);
    if (Number(y.earlyMin) > 0) out.push(`早退 ${Number(y.earlyMin)} 分`);
    if (status === "noHandover") out.push("未交接");
    if (status === "noIn") out.push("未打上班");
    if (status === "absent") out.push("曠職");
    if (Number(y.otMin) > 0) out.push(`加班 ${Number(y.otMin)} 分`);
    if (y.inAt && y.outAt && y.workMin != null) out.push(`工時 ${(Number(y.workMin) / 60).toFixed(1)} 小時`);
    return out;
  }
  function recordStatusText(x) {
    const y = x || {};
    if (y.inAt && y.outAt) return "已完成";
    if (y.inAt) return "上班中";
    return "未完成";
  }

  /* 依需求載入外部／本地腳本（同一網址僅載入一次） */
  const _scriptCache = {};
  function loadScriptOnce(url) {
    const key = String(url || "");
    if (!key) return Promise.reject(new Error("bad-url"));
    if (_scriptCache[key]) return _scriptCache[key];
    _scriptCache[key] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = key;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { delete _scriptCache[key]; reject(new Error(`load-failed:${key}`)); };
      document.head.appendChild(s);
    });
    return _scriptCache[key];
  }

  /* 通用彈窗：回傳 { wrap, card, close } */
  function openModal(innerHtml) {
    const wrap = document.createElement("div");
    wrap.className = "wc-modalwrap";
    wrap.innerHTML = `<div class="wc-modalcard">${innerHtml}</div>`;
    document.body.appendChild(wrap);
    const close = () => { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); };
    wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
    return { wrap, card: wrap.querySelector(".wc-modalcard"), close };
  }

  async function ensurePdfViewer() {
    if (typeof window.openPdfViewer === "function") return;
    try { await loadScriptOnce("js/pdf-viewer-launcher.js?v=4"); } catch (e) { console.warn("pdf viewer loader failed", e); }
  }

  /* 產生 A4 直式 PDF（先由 html2canvas 擷取，再由 jsPDF 分頁），最後交給預覽頁 */
  async function renderRecordPdf(innerHtml, filename) {
    if (!window.html2canvas) await loadScriptOnce("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
    const h2c = window.html2canvas;
    if (!h2c) throw new Error("html2canvas 未載入");
    const host = document.createElement("div");
    host.className = "wc-pdfhost";
    const page = document.createElement("div");
    page.className = "wc-pdfpage";
    page.innerHTML = innerHtml;
    host.appendChild(page);
    document.body.appendChild(host);
    try {
      const canvas = await h2c(page, { scale: 2, backgroundColor: "#ffffff", useCORS: true, windowWidth: page.scrollWidth });
      const imgData = canvas.toDataURL("image/jpeg", 0.92);
      const mod = await import("https://esm.sh/jspdf@2.5.1");
      const JsPDF = mod && (mod.jsPDF || mod.default);
      if (!JsPDF) throw new Error("jspdf 未載入");
      const pdf = new JsPDF({ orientation: "p", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const ratio = canvas.height / canvas.width;
      const rawH = ratio * pageW;
      /* 分頁：內容僅略微超出時等比縮小，避免最後一頁只印出一小條 */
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
      await ensurePdfViewer();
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

  /* 打卡點紀錄：解析點位名稱與區域（舊資料無名稱時以設定比對） */
  function patrolLocInfo(p) {
    const x = p || {};
    let name = String(x.locationName || "").trim();
    let zone = String(x.zone || "").trim();
    if (!name) {
      const loc = state.locations.find((l) => String(l.id || "") === String(x.locationId || "")) || null;
      name = loc ? String(loc.name || "") : "";
      if (!zone && loc) zone = String(loc.zone || "");
    }
    return { name: name || "打卡點", zone };
  }
  /* 清潔重點（含勾選狀態）文字：已勾選綠勾、未勾選紅叉 */
  function recordPointsHtml(p) {
    const pts = patrolPoints(p);
    if (!pts.length) return "—";
    return pts.map((l) => `<div style="color:${l.on ? "#15803d" : "#b91c1c"};white-space:nowrap;">${l.on ? "✓" : "✗"} ${esc(l.name)}</div>`).join("");
  }
  function buildRecordPdfHtml(rows, meta) {
    const m = meta || {};
    const trs = rows.map((x) => {
      const loc = patrolLocInfo(x);
      const ts = x.updatedAt || x.createdAt || null;
      return `
      <tr>
        <td>${esc(fmtDateKey(x.dateKey))}</td>
        <td>${esc(loc.name)}</td>
        <td>${esc(loc.zone || "—")}</td>
        <td>${esc(fmtMsTime(tsToMs(ts)))}</td>
        <td>${esc(patrolWho(x) || "—")}</td>
        <td class="fl">${recordPointsHtml(x)}</td>
      </tr>`;
    }).join("");
    return `
      <div class="pdf-doc">
        <div class="pdf-hd">
          <div class="pdf-hd-left">
            <div class="pdf-commlabel">社區名稱</div>
            <div class="pdf-commname">${esc(m.communityName || "—")}</div>
          </div>
          <div class="pdf-title">${esc(modeLabel())}打卡紀錄</div>
        </div>
        <div class="pdf-meta">
          <span>製表：${esc(m.userName || "—")}</span>
          <span>期間：${esc(m.start || "")} ～ ${esc(m.end || "")}</span>
          <span>列印：${esc(fmtDateTime(new Date()))}</span>
        </div>
        <table class="pdf-tbl">
          <thead><tr><th>日期</th><th>打卡點</th><th>區域</th><th>完成時間</th><th>執行人</th><th>清潔重點</th></tr></thead>
          <tbody>${trs || `<tr><td colspan="6" class="empty">此期間尚無打卡紀錄</td></tr>`}</tbody>
        </table>
        <div class="pdf-foot">共 ${rows.length} 筆紀錄</div>
      </div>`;
  }

  /* 匯出 PDF：選擇日期區間後產生 A4 直式（可於預覽頁再匯出） */
  function openRecordExport() {
    const today = todayKey();
    const defStart = `${today.slice(0, 7)}-01`;
    const m = openModal(`
      <div class="wc-modalhd"><h3>匯出打卡紀錄 PDF</h3></div>
      <div class="wc-modalbd">
        <div class="wc-field"><label>起始日期</label><input type="date" id="wcExpStart" value="${esc(defStart)}" max="${esc(today)}"></div>
        <div class="wc-field"><label>結束日期</label><input type="date" id="wcExpEnd" value="${esc(today)}" max="${esc(today)}"></div>
        <div class="wc-modalnote">A4 直式；按下「預覽 PDF」後會開啟預覽頁，可於該頁匯出檔案。</div>
      </div>
      <div class="wc-modalfoot">
        <button class="wc-btn ghost" type="button" data-cancel="1">取消</button>
        <button class="wc-btn primary" type="button" data-ok="1">預覽 PDF</button>
      </div>
    `);
    const startEl = m.card.querySelector("#wcExpStart");
    const endEl = m.card.querySelector("#wcExpEnd");
    const ok = m.card.querySelector("[data-ok]");
    m.card.querySelector("[data-cancel]").onclick = m.close;
    ok.onclick = async () => {
      const start = String(startEl.value || "").trim();
      const end = String(endEl.value || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) { toast("請選擇起訖日期", true); return; }
      if (start > end) { toast("起始日期不可晚於結束日期", true); return; }
      ok.disabled = true;
      ok.textContent = "產生中…";
      try {
        const snap = await patrolsRef().where("dateKey", ">=", start).where("dateKey", "<=", end).get();
        const rows = [];
        snap.forEach((d) => {
          const x = d.data() || {};
          rows.push(Object.assign({ id: d.id }, x));
        });
        rows.sort((a, b) => {
          const c = String(a.dateKey || "").localeCompare(String(b.dateKey || ""));
          if (c) return c;
          return (tsToMs(a.updatedAt || a.createdAt) || 0) - (tsToMs(b.updatedAt || b.createdAt) || 0);
        });
        if (!rows.length) {
          toast("此期間尚無打卡紀錄", true);
          ok.disabled = false;
          ok.textContent = "預覽 PDF";
          return;
        }
        /* 匯出前補齊執行人姓名與社區名稱（內嵌模式可能未帶入） */
        await hydrateRecordUsers(rows);
        const communityName = await ensureCommunityName();
        const html = buildRecordPdfHtml(rows, {
          userName: state.userName,
          communityName,
          start,
          end,
        });
        await renderRecordPdf(html, `${modeLabel()}打卡紀錄_${start}_${end}.pdf`);
        m.close();
      } catch (e) {
        console.warn("export record pdf failed", e);
        toast("產生 PDF 失敗，請稍後再試", true);
        ok.disabled = false;
        ok.textContent = "預覽 PDF";
      }
    };
  }

  function makeShareToken() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function renderShareResult(bd, ft, url, closeFn) {
    bd.innerHTML = `
      <div class="wc-modalnote">分享連結已建立，任何人不需登入即可開啟：</div>
      <div class="wc-shareurl" id="wcShareUrl" role="link" tabindex="0">${esc(url)}</div>
    `;
    ft.innerHTML = `
      <button class="wc-btn ghost" type="button" data-copy="1">複製連結</button>
      <button class="wc-btn ghost" type="button" data-open="1">開啟預覽</button>
      <button class="wc-btn primary" type="button" data-share="1">分享</button>
      <button class="wc-btn ghost" type="button" data-close="1">關閉</button>
    `;
    const openIt = () => window.open(url, "_blank", "noopener");
    const copy = async () => {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(url);
        } else {
          const ta = document.createElement("textarea");
          ta.value = url;
          ta.style.position = "fixed";
          ta.style.left = "-10000px";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        toast("已複製分享連結");
      } catch { toast("複製失敗，請長按連結手動複製", true); }
    };
    const shareUrl = bd.querySelector("#wcShareUrl");
    if (shareUrl) {
      shareUrl.onclick = openIt;
      shareUrl.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openIt(); } };
    }
    ft.querySelector("[data-copy]").onclick = copy;
    ft.querySelector("[data-open]").onclick = openIt;
    ft.querySelector("[data-close]").onclick = closeFn;
    ft.querySelector("[data-share]").onclick = async () => {
      if (navigator.share) {
        try { await navigator.share({ title: `${modeLabel()}打卡紀錄`, text: `社區${modeLabel()}打卡紀錄分享`, url }); return; } catch {}
      }
      copy();
    };
  }

  /* 分享：產生免登入連結，顯示本社區的清潔打卡紀錄 */
  function openRecordShare() {
    const m = openModal(`
      <div class="wc-modalhd"><h3>分享打卡紀錄</h3></div>
      <div class="wc-modalbd" id="wcShareBd">
        <div class="wc-modalnote">將產生一個<strong>免登入</strong>連結，顯示本社區的「${esc(modeLabel())}」打卡紀錄（同「紀錄」內容、不限日期）。</div>
      </div>
      <div class="wc-modalfoot" id="wcShareFt">
        <button class="wc-btn ghost" type="button" data-cancel="1">取消</button>
        <button class="wc-btn primary" type="button" data-ok="1">產生連結</button>
      </div>
    `);
    const bd = m.card.querySelector("#wcShareBd");
    const ft = m.card.querySelector("#wcShareFt");
    m.card.querySelector("[data-cancel]").onclick = m.close;
    const ok = m.card.querySelector("[data-ok]");
    ok.onclick = async () => {
      if (!state.communityId) { toast("缺少社區資訊", true); return; }
      ok.disabled = true;
      ok.textContent = "產生中…";
      try {
        const snap = await checkinsRef().orderBy("workDate", "desc").limit(500).get();
        const records = [];
        snap.forEach((d) => {
          const x = d.data() || {};
          records.push({
            name: String(x.name || ""),
            workDate: String(x.workDate || ""),
            inAt: tsToMs(x.inAt),
            outAt: tsToMs(x.outAt),
            status: String(x.status || ""),
            lateMin: Number(x.lateMin) || 0,
            earlyMin: Number(x.earlyMin) || 0,
            otMin: Number(x.otMin) || 0,
            workMin: x.workMin == null ? null : Number(x.workMin),
          });
        });
        if (!records.length) {
          toast("尚無打卡紀錄可分享", true);
          ok.disabled = false;
          ok.textContent = "產生連結";
          return;
        }
        const token = makeShareToken();
        await db.collection("communities").doc(state.communityId).collection("clean_share_links").doc(token).set({
          communityId: state.communityId,
          communityName: state.communityName || "",
          createdByName: state.userName || "",
          createdAt: serverTs(),
          count: records.length,
          records,
        });
        const url = new URL(`clean-record-share.html?c=${encodeURIComponent(state.communityId)}&t=${encodeURIComponent(token)}`, location.href).href;
        renderShareResult(bd, ft, url, m.close);
      } catch (e) {
        console.warn("create share link failed", e);
        toast("產生分享連結失敗，請稍後再試", true);
        ok.disabled = false;
        ok.textContent = "產生連結";
      }
    };
  }

  function renderTab() {
    /* 內嵌於其他工作人員頁時沒有本頁容器，只重繪清潔群 */
    if (!el.body || !el.nav) { if (state.tab === "clean") renderCleanGroup(); return; }
    if (!state.ready) { el.body.innerHTML = `<div class="wc-empty">載入中…</div>`; return; }
    el.body.scrollTop = 0;
    if (state.tab === "punch") renderPunch();
    else if (state.tab === "clean") renderCleanGroup();
    else if (state.tab === "record") renderRecord();
    else renderDutyTab(state.tab);
    el.nav.querySelectorAll("[data-wc-tab]").forEach((b) => {
      const on = b.getAttribute("data-wc-tab") === state.tab;
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    const funcBtn = el.nav.querySelector("[data-wd-func-open]");
    if (funcBtn) {
      if (state.tab === "journal" || state.tab === "clean") funcBtn.setAttribute("aria-current", "page");
      else funcBtn.removeAttribute("aria-current");
    }
  }

  function dutyCtx() {
    const p = state.profile || {};
    return {
      db,
      cid: state.communityId,
      uid: state.user ? state.user.uid : "",
      userName: state.userName || "",
      category: String(p.category || p.role || "清潔"),
      role: "clean",
      communityId: state.communityId,
      communityName: state.communityName,
      user: state.user,
      profile: p,
    };
  }

  function stopDutyTabs() {
    try {
      if (window.NwWorkerDuty && typeof window.NwWorkerDuty.teardown === "function") window.NwWorkerDuty.teardown();
    } catch {}
  }

  function renderDutyTab(key) {
    const mod = window.NwWorkerDuty;
    if (!mod || !mod.tabs || typeof mod.tabs[key] !== "function") {
      el.body.innerHTML = `<section class="wc-card"><div class="wc-empty">勤務模組載入失敗，請重新整理。</div></section>`;
      return;
    }
    let view = null;
    try { view = mod.tabs[key](dutyCtx()); } catch (e) { console.warn("duty tab failed", e); }
    if (!view) {
      el.body.innerHTML = `<section class="wc-card"><div class="wc-empty">勤務模組載入失敗，請重新整理。</div></section>`;
      return;
    }
    el.body.innerHTML = view.html;
    if (typeof view.bind === "function") view.bind(el.body);
  }

  /* ---------- actions ---------- */
  /* 依目前畫面狀態算出本次打卡的出勤欄位（與 worker-duty.js 共用同一規則） */
  function punchOutcome(type) {
    const mod = window.NwWorkerDuty;
    if (!mod || !mod.utils || typeof mod.utils.evalAttendance !== "function") return {};
    const duty = typeof mod.utils.mergedDuty === "function" ? mod.utils.mergedDuty(state.dutySettings) : (mod.DEFAULT_DUTY || {});
    const cat = String((state.profile && (state.profile.category || state.profile.role)) || "清潔").trim();
    const shift = String(state.todayShift || "");
    const next = Object.assign({}, state.todayCheckin || {});
    if (type === "in") { next.inAt = new Date(); next.outAt = null; } else { next.outAt = new Date(); }
    const ev = mod.utils.evalAttendance(duty, cat, shift, next, { dateKey: todayKey(), hasShift: !!shift, handovered: false });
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

  async function savePunch(type, photo, meta) {
    const ref = checkinsRef().doc(todayCheckinId());
    const now = serverTs();
    const geo = {
      latitude: meta && meta.latitude != null ? meta.latitude : null,
      longitude: meta && meta.longitude != null ? meta.longitude : null,
      distance: meta && meta.distance != null ? meta.distance : null,
      accuracy: meta && meta.accuracy != null ? meta.accuracy : null,
    };
    const payload = {
      uid: state.user.uid, name: state.userName || "",
      workDate: todayKey(), communityId: state.communityId, updatedAt: now,
    };
    if (type === "in") {
      Object.assign(payload, { inAt: now, outAt: null, inPhoto: photo || "", inGeo: geo });
    } else {
      Object.assign(payload, { outAt: now, outPhoto: photo || "", outGeo: geo });
    }
    Object.assign(payload, punchOutcome(type));
    await ref.set(payload, { merge: true });
  }

  function optimisticPunchRecord(base, type, photo, meta) {
    const now = new Date();
    const geo = {
      latitude: meta && meta.latitude != null ? meta.latitude : null,
      longitude: meta && meta.longitude != null ? meta.longitude : null,
      distance: meta && meta.distance != null ? meta.distance : null,
      accuracy: meta && meta.accuracy != null ? meta.accuracy : null,
    };
    const next = Object.assign({}, base || {}, {
      uid: state.user ? state.user.uid : "",
      name: state.userName || "",
      workDate: todayKey(),
      communityId: state.communityId,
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

  function applyOptimisticPunch(type, photo, meta) {
    state.todayCheckin = optimisticPunchRecord(state.todayCheckin, type, photo, meta);
    if (state.tab === "punch") renderPunch();
  }

  function doPunch(type, btn) {
    if (!state.communityId) { toast("缺少社區資訊", true); return; }
    if (!state.user) { toast("尚未登入", true); return; }
    if (!window.NwPunchFlow) { toast("打卡模組載入失敗，請重新整理", true); return; }
    const isIn = type === "in";
    let lastPhoto = "";
    let lastMeta = null;
    if (btn) btn.disabled = true;
    window.NwPunchFlow.open({
      db,
      communityId: state.communityId,
      title: isIn ? "上班打卡" : "下班打卡",
      onConfirm: (photo, meta) => {
        lastPhoto = photo || "";
        lastMeta = meta || null;
        return savePunch(type, photo, meta);
      },
    }).then((r) => {
      if (btn) { try { btn.disabled = false; } catch {} }
      if (r && r.ok) {
        applyOptimisticPunch(type, lastPhoto, lastMeta);
        toast((isIn ? "上班" : "下班") + "打卡成功 " + fmtTime(new Date()));
      }
    }).catch((e) => {
      console.error(e);
      if (btn) { try { btn.disabled = false; } catch {} }
      toast("打卡失敗，請稍後再試", true);
    });
  }

  /* 標記通報完成（清潔模組寫 clean_reports、巡邏模組寫 patrol_reports） */
  async function markReportDone(id, btn) {
    if (!id) return;
    btn.disabled = true;
    btn.textContent = "處理中…";
    try {
      await reportsRef().doc(String(id)).set({
        status: "done",
        handledBy: state.user ? state.user.uid : "",
        handledByName: state.userName || "",
        handledAt: serverTs(),
        updatedAt: serverTs(),
      }, { merge: true });
      toast("已標記完成");
    } catch (e) {
      console.error(e);
      toast("更新失敗，請稍後再試", true);
      btn.disabled = false;
      btn.textContent = "標記完成";
    }
  }

  async function togglePatrolDone(locId, markDone, source, btn, extra) {
    const loc = state.locations.find((x) => String(x.id) === String(locId));
    if (!loc) { toast("找不到巡邏點", true); return; }
    if (!state.communityId || !state.user) { toast("缺少社區或登入資訊", true); return; }
    const ex = extra || {};
    const exPoints = Array.isArray(ex.points) ? ex.points : [];
    const exPhoto = String(ex.photo || "");
    const dateKey = state.patrolDate || todayKey();
    const docId = `${dateKey}__${loc.id}`;
    const now = serverTs();
    if (btn) { btn.disabled = true; btn.textContent = markDone ? "打卡中…" : "處理中…"; }
    /* 目前無網路：先暫存在本機，待連線後自動上傳 */
    if (markDone && typeof navigator !== "undefined" && navigator.onLine === false) {
      queuePatrolCheckin(loc, source, { points: exPoints, photo: exPhoto });
      toast(`${loc.name || "巡邏點"} 已離線打卡，待連線後自動上傳`);
      renderTab();
      return;
    }
    try {
      if (markDone) {
        await patrolsRef().doc(docId).set({
          communityId: state.communityId,
          dateKey,
          locationId: loc.id,
          locationName: loc.name || "",
          zone: loc.zone || "",
          uid: state.user ? state.user.uid : "",
          name: state.userName || "",
          source: source || "worker",
          points: exPoints,
          allPoints: pointsOf(loc),
          photo: exPhoto,
          createdAt: now,
          updatedAt: now,
        }, { merge: true });
        toast(`${loc.name || "巡邏點"} 已完成巡邏打卡`);
      } else {
        await patrolsRef().doc(docId).delete();
        toast(`${loc.name || "巡邏點"} 已取消打卡`);
      }
    } catch (e) {
      console.error(e);
      if (markDone) {
        queuePatrolCheckin(loc, source, { points: exPoints, photo: exPhoto });
        toast("目前無網路，已暫存打卡，待連線後自動上傳");
        renderTab();
        return;
      }
      toast("更新失敗，請稍後再試", true);
      if (btn) { btn.disabled = false; btn.textContent = "取消完成"; }
    }
  }

  function parsePatrolCode(text) {
    const raw = String(text || "").trim();
    if (!raw) return null;
    let locId = "";
    let k = "";
    const m1 = raw.match(/[?&]patrol=([^&#]+)/i) || raw.match(/[?&]loc=([^&#]+)/i);
    const m2 = raw.match(/[?&]k=([^&#]+)/i);
    if (m1) locId = decodeURIComponent(m1[1]);
    if (m2) k = decodeURIComponent(m2[1]);
    if (!locId) {
      try {
        const o = JSON.parse(raw);
        if (o && (o.patrol || o.loc || o.locId)) locId = String(o.patrol || o.loc || o.locId);
        if (o && o.k) k = String(o.k);
      } catch {}
    }
    return locId ? { locId, k } : null;
  }

  /* 純文字標籤（NFC 標籤常直接寫入「位置代碼」）：以代碼或位置 ID 比對 */
  function findLocByPlainTag(text) {
    const raw = String(text || "").trim();
    if (!raw || /\s/.test(raw)) return null;
    const up = raw.toUpperCase();
    return state.locations.find((x) => String(x.code || "").trim().toUpperCase() === up)
      || state.locations.find((x) => String(x.id) === raw)
      || null;
  }

  /* 驗證掃描／感應到的內容是否為本社區的有效巡邏點 */
  function validatePatrolCode(text) {
    const parsed = parsePatrolCode(text);
    let loc = null;
    let k = "";
    if (parsed) {
      loc = state.locations.find((x) => String(x.id) === String(parsed.locId)) || null;
      k = parsed.k;
    }
    if (!loc) {
      loc = findLocByPlainTag(text);
      if (!loc) return { ok: false, msg: "非本社區打卡點" };
      k = String(loc.code || "");
    }
    if (loc.enabled === false) return { ok: false, msg: "此巡邏點已停用" };
    if (!isPatrolLoc(loc)) return { ok: false, msg: "此位置未開放巡邏打卡" };
    const code = String(loc.code || "").trim();
    if (code && k && String(k) !== code) return { ok: false, msg: "QR code 驗證失敗" };
    return { ok: true, loc };
  }

  /* 開啟該巡邏點的打卡確認（清潔重點／拍照）頁面；完成後才會列入打卡紀錄 */
  function openPatrolConfirm(loc, source) {
    state.highlightPatrolId = String(loc.id);
    state.tab = "clean";
    state.sub = "punch";
    /* 內嵌於其他工作人員頁時沒有本頁 #wcBody／#wcNav，只能重繪清潔群，避免整頁渲染失敗 */
    try {
      if (embedRoot) renderCleanGroup();
      else renderTab();
    } catch (e) { console.warn("patrol confirm render failed", e); }
    const existing = state.patrols.find((p) => String(p.locationId || "") === String(loc.id)) || null;
    openPatrolConfirmModal(loc, source || "scan", existing);
  }

  async function handlePatrolCode(text, source) {
    const v = validatePatrolCode(text);
    if (!v.ok) { toast(v.msg, true); return; }
    openPatrolConfirm(v.loc, source);
  }

  /* ---------- 掃碼／感應成功：清潔重點與拍照確認 ---------- */
  async function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const MAX_SIDE = 480;
            const JPEG_Q = 0.62;
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
            const cv = document.createElement("canvas");
            cv.width = w; cv.height = h;
            const ctx = cv.getContext("2d");
            ctx.drawImage(img, 0, 0, w, h);
            resolve(cv.toDataURL("image/jpeg", JPEG_Q));
          } catch (e) { reject(e); }
        };
        img.onerror = () => reject(new Error("image load failed"));
        img.src = String(reader.result || "");
      };
      reader.onerror = () => reject(new Error("read failed"));
      reader.readAsDataURL(file);
    });
  }

  function openPatrolConfirmModal(loc, source, existing) {
    const old = document.getElementById("wcPatrolConfirm");
    if (old && old.parentNode) old.parentNode.removeChild(old);

    const single = pointModeOf(loc) === "single";
    const done = Boolean(existing);
    /* 清潔重點：該打卡點「設定」中的項目；已完成的紀錄項目也一併保留 */
    const allPoints = pointsOf(loc).slice();
    let sel = [];
    if (existing && Array.isArray(existing.points)) {
      existing.points.forEach((p) => {
        const s = String(p || "").trim();
        if (s) { sel.push(s); if (allPoints.indexOf(s) < 0) allPoints.push(s); }
      });
    }
    const chip = (p) => {
      const on = sel.indexOf(p) >= 0;
      return `<button type="button" data-pc-point="${esc(p)}" style="padding:8px 12px;border-radius:999px;border:1px solid ${on ? "var(--wc-red,#e11d48)" : "#e5e7eb"};background:${on ? "#fee2e2" : "#fff"};color:${on ? "#b91c1c" : "#374151"};font-weight:900;font-size:14px;cursor:pointer;font-family:inherit;">${on ? "✓ " : ""}${esc(p)}</button>`;
    };

    const wrap = document.createElement("div");
    wrap.id = "wcPatrolConfirm";
    wrap.style.cssText = "position:fixed;inset:0;z-index:99998;background:rgba(17,24,39,.55);display:flex;align-items:flex-end;justify-content:center;";
    wrap.innerHTML = `
      <div style="width:100%;max-width:520px;max-height:92dvh;overflow:auto;background:#fff;border-radius:20px 20px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom,0px));box-shadow:0 -8px 30px rgba(0,0,0,.2);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div>
            <div style="font-size:17px;font-weight:900;color:#111827;">${done ? "更新清潔紀錄" : "完成清潔"}</div>
            <div style="font-size:14px;font-weight:700;color:#6b7280;margin-top:2px;">${esc(loc.name || "巡邏點")}${loc.zone ? `　·　${esc(loc.zone)}` : ""}</div>
          </div>
          <button type="button" id="wcPcClose" style="border:0;background:#f3f4f6;color:#374151;border-radius:999px;width:32px;height:32px;font-size:16px;font-weight:900;cursor:pointer;">×</button>
        </div>

        <div style="margin-top:16px;font-size:15px;font-weight:900;color:#374151;">清潔重點 <span style="font-weight:700;color:#9ca3af;font-size:14px;">（${single ? "單選" : "可複選"}）</span></div>
        <div id="wcPcPoints" style="margin-top:10px;display:flex;flex-direction:column;gap:8px;"></div>
        ${loc.note ? `<div style="margin-top:12px;padding:10px 12px;border-radius:12px;background:#f9fafb;border:1px solid #e5e7eb;"><div style="font-weight:900;font-size:13px;margin-bottom:4px;">注意事項</div><div style="font-size:14px;color:#374151;white-space:pre-wrap;">${esc(loc.note)}</div></div>` : ""}

        <div style="margin-top:16px;font-size:15px;font-weight:900;color:#374151;">清潔照片 <span style="font-weight:700;color:#9ca3af;font-size:14px;">（選填，最多一張）</span></div>
        <div style="margin-top:10px;">
          <input type="file" id="wcPcPhotoInput" accept="image/*" capture="environment" style="display:none;" />
          <button type="button" id="wcPcPhotoBtn" style="width:100%;border:1.5px dashed #d1d5db;background:#f9fafb;border-radius:14px;padding:12px;font-size:15px;font-weight:900;color:#374151;cursor:pointer;">＋ 拍照 / 選擇照片</button>
          <div id="wcPcPhotoBox" style="display:none;margin-top:10px;position:relative;">
            <img id="wcPcPhotoImg" alt="清潔照片" style="width:100%;max-height:240px;object-fit:cover;border-radius:14px;display:block;" />
            <button type="button" id="wcPcPhotoDel" style="position:absolute;top:8px;right:8px;border:0;background:rgba(17,24,39,.72);color:#fff;border-radius:999px;padding:6px 10px;font-size:14px;font-weight:900;cursor:pointer;">移除</button>
          </div>
        </div>

        <div style="display:flex;gap:10px;margin-top:20px;">
          <button type="button" id="wcPcCancel" style="flex:1 1 0;border:1px solid #e5e7eb;background:#fff;color:#374151;border-radius:14px;padding:13px;font-size:14px;font-weight:900;cursor:pointer;">取消</button>
          <button type="button" id="wcPcConfirm" style="flex:2 1 0;border:0;background:var(--wc-red,#e11d48);color:#fff;border-radius:14px;padding:13px;font-size:14px;font-weight:900;cursor:pointer;">${done ? "更新完成" : "確認完成"}</button>
        </div>
        <div style="margin-top:8px;font-size:13px;font-weight:700;color:#9ca3af;text-align:center;">按下後才會列入今日打卡紀錄</div>
      </div>`;
    document.body.appendChild(wrap);

    let photoData = "";
    let busy = false;
    document.body.style.overflow = "hidden";

    function close() {
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      document.body.style.overflow = "";
    }

    /* 清潔重點：點選切換（單選模式一次僅一項） */
    const pointsBox = document.getElementById("wcPcPoints");
    function renderPoints() {
      if (!pointsBox) return;
      pointsBox.innerHTML = allPoints.map(chip).join("");
      pointsBox.querySelectorAll("[data-pc-point]").forEach((b) => {
        b.onclick = () => {
          const p = String(b.getAttribute("data-pc-point") || "");
          if (single) sel = sel.indexOf(p) >= 0 ? [] : [p];
          else { const i = sel.indexOf(p); if (i >= 0) sel.splice(i, 1); else sel.push(p); }
          renderPoints();
        };
      });
    }
    renderPoints();

    const closeBtn = document.getElementById("wcPcClose");
    if (closeBtn) closeBtn.onclick = close;
    const cancelBtn = document.getElementById("wcPcCancel");
    if (cancelBtn) cancelBtn.onclick = close;

    const photoInput = document.getElementById("wcPcPhotoInput");
    const photoBtn = document.getElementById("wcPcPhotoBtn");
    const photoBox = document.getElementById("wcPcPhotoBox");
    const photoImg = document.getElementById("wcPcPhotoImg");
    const photoDel = document.getElementById("wcPcPhotoDel");
    if (photoBtn && photoInput) photoBtn.onclick = () => photoInput.click();
    if (photoDel) photoDel.onclick = () => {
      photoData = "";
      if (photoBox) photoBox.style.display = "none";
      if (photoImg) photoImg.removeAttribute("src");
      if (photoBtn) { photoBtn.disabled = false; photoBtn.style.display = "block"; photoBtn.textContent = "＋ 拍照 / 選擇照片"; }
    };
    /* 已完成的紀錄：帶出原有照片 */
    if (existing && existing.photo && photoImg && photoBox && photoBtn) {
      photoData = String(existing.photo);
      photoImg.src = photoData;
      photoBox.style.display = "block";
      photoBtn.style.display = "none";
    }
    if (photoInput) {
      photoInput.onchange = async () => {
        const f = photoInput.files && photoInput.files[0];
        photoInput.value = "";
        if (!f) return;
        if (photoBtn) { photoBtn.disabled = true; photoBtn.textContent = "處理照片中…"; }
        try {
          photoData = await compressImageFile(f);
          if (photoImg) photoImg.src = photoData;
          if (photoBox) photoBox.style.display = "block";
          if (photoBtn) photoBtn.style.display = "none";
        } catch (e) {
          console.warn("photo compress failed", e);
          toast("照片處理失敗，請重拍", true);
        } finally {
          if (photoBtn && !photoData) { photoBtn.disabled = false; photoBtn.textContent = "＋ 拍照 / 選擇照片"; }
        }
      };
    }

    const confirmBtn = document.getElementById("wcPcConfirm");
    if (confirmBtn) {
      confirmBtn.onclick = async () => {
        if (busy) return;
        busy = true;
        confirmBtn.disabled = true;
        confirmBtn.textContent = "處理中…";
        close();
        await togglePatrolDone(loc.id, true, (existing && existing.source) || source || "scan", null, { points: sel.slice(), photo: photoData });
      };
    }
  }

  async function maybeAutoPatrol() {
    if (state.autoPatrolHandled) return;
    const locId = String(getParam("patrol") || getParam("loc") || "").trim();
    if (!locId) { state.autoPatrolHandled = true; return; }
    if (!state.locations.length) return;
    state.autoPatrolHandled = true;
    const k = String(getParam("k") || "");
    await handlePatrolCode(`?patrol=${encodeURIComponent(locId)}&k=${encodeURIComponent(k)}`);
  }

  /* ---------- 掃描 QR code ---------- */
  async function stopPatrolScan() {
    const scanner = state.scanner;
    state.scanner = null;
    if (scanner) {
      try { await scanner.stop(); } catch {}
      try { scanner.clear(); } catch {}
    }
    closeScanWrap();
  }

  /* ---------- NFC 感應（與 QR code 相同內容） ---------- */
  let nfcReader = null;

  function nfcSupported() { return typeof window.NDEFReader === "function"; }

  function readNdefText(message) {
    let out = "";
    const records = (message && message.records) || [];
    for (const r of records || []) {
      try {
        if (!r || !r.data) continue;
        const rt = String(r.recordType || "");
        if (rt === "text") out += new TextDecoder(r.encoding || "utf-8").decode(r.data);
        else if (rt === "url" || rt === "absolute-url") out += new TextDecoder().decode(r.data);
        else if (rt === "mime") out += new TextDecoder().decode(r.data);
      } catch (e) { console.warn("read ndef record failed", e); }
    }
    return out.trim();
  }

  function showNfcOverlay() {
    if (document.getElementById("wcNfcWrap")) return;
    const wrap = document.createElement("div");
    wrap.id = "wcNfcWrap";
    wrap.style.cssText = "position:fixed;inset:0;z-index:99997;background:rgba(17,24,39,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:#fff;padding:24px;text-align:center;";
    wrap.innerHTML = `
      <div style="font-size:54px;line-height:1;">&#128246;</div>
      <div style="font-size:16px;font-weight:900;">將手機靠近巡邏點 NFC 標籤</div>
      <div style="font-size:14px;color:#d1d5db;font-weight:700;">NFC 標籤內容須與 QR code 相同</div>
      <button type="button" id="wcNfcClose" style="margin-top:12px;border:1px solid rgba(255,255,255,.4);background:transparent;color:#fff;border-radius:999px;padding:9px 22px;font-size:15px;font-weight:900;cursor:pointer;">取消</button>
    `;
    document.body.appendChild(wrap);
    const c = document.getElementById("wcNfcClose");
    if (c) c.onclick = () => stopNfcScan();
  }

  function stopNfcScan() {
    if (nfcReader) {
      try { nfcReader.onreading = null; } catch {}
      try { nfcReader.onreadingerror = null; } catch {}
      nfcReader = null;
    }
    const w = document.getElementById("wcNfcWrap");
    if (w && w.parentNode) w.parentNode.removeChild(w);
  }

  async function startNfcScan() {
    if (!nfcSupported()) { toast("此裝置或瀏覽器不支援 NFC，請改用 QR code 掃描", true); return; }
    if (nfcReader) return;
    try {
      const reader = new window.NDEFReader();
      await reader.scan();
      nfcReader = reader;
      showNfcOverlay();
      reader.onreading = (ev) => {
        const text = readNdefText(ev && ev.message);
        stopNfcScan();
        if (!text) { toast("NFC 標籤沒有可用內容", true); return; }
        handlePatrolCode(text, "nfc");
      };
      reader.onreadingerror = () => { toast("NFC 感應失敗，請再靠近一次", true); };
    } catch (e) {
      console.warn("nfc scan failed", e);
      nfcReader = null;
      stopNfcScan();
      toast("無法開啟 NFC，請確認已允許權限", true);
    }
  }

  /* ==================== 清潔位置設定（與後台共用 clean_locations，即時同步） ==================== */
  const CLN_POINT_OPTIONS = ["清潔", "消毒", "垃圾清運", "地板拖洗", "玻璃擦拭", "廁所清潔", "垃圾分類", "補充耗材"];
  const CLN_KIND_OPTIONS = [
    { key: "report", label: "通報位置（住戶可回報）" },
    { key: "patrol", label: "打卡位置（清潔人員打卡）" },
    { key: "both", label: "兩者皆是" },
  ];
  const CLN_CODE_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

  function genLocCode(len) {
    let s = "";
    for (let i = 0; i < (len || 8); i += 1) s += CLN_CODE_CHARS[Math.floor(Math.random() * CLN_CODE_CHARS.length)];
    return s;
  }
  function clnIsReportLoc(loc) { const k = kindOf(loc); return k === "report" || k === "both"; }
  function freqOf(loc) {
    const f = (loc && loc.freq) || {};
    return {
      type: String(f.type || "day") === "span" ? "span" : "day",
      times: Math.max(1, Number(f.times) || 1),
      days: Math.max(1, Number(f.days) || 1),
    };
  }
  function freqText(loc) {
    const f = freqOf(loc);
    return f.type === "span" ? `每 ${f.days} 日 1 次` : `一日 ${f.times} 次`;
  }
  function clnKindTag(k) {
    if (k === "patrol") return `<span class="wc-tag" style="background:rgba(22,163,74,.10);color:#1b7f3a;">打卡點</span>`;
    if (k === "both") return `<span class="wc-tag" style="background:rgba(124,58,237,.10);color:#6d28d9;">通報＋打卡</span>`;
    return `<span class="wc-tag" style="background:rgba(37,99,235,.10);color:#1d4ed8;">通報點</span>`;
  }
  function findLoc(id) {
    return state.locations.find((x) => String(x.id) === String(id || "")) || null;
  }
  function clnBaseUrl() {
    try { return location.origin + location.pathname.replace(/[^/]+$/, ""); } catch { return ""; }
  }
  /* 位置的 QR code 目標網址（住戶通報 / 打卡） */
  function clnQrTargets(loc) {
    const out = [];
    const cid = state.communityId || "";
    const code = String(loc.code || "");
    if (clnIsReportLoc(loc)) out.push({ label: "住戶通報", url: `${clnBaseUrl()}clean-report.html?c=${encodeURIComponent(cid)}&loc=${encodeURIComponent(loc.id)}&k=${encodeURIComponent(code)}` });
    if (isPatrolLoc(loc)) {
      /* 督勤為幹部模組：打卡 QR 導向幹部頁並開啟督勤模組；清潔／巡邏導向清潔頁 */
      const url = state.mode === "supervise"
        ? `${clnBaseUrl()}worker-company.html?c=${encodeURIComponent(cid)}&func=supervise&loc=${encodeURIComponent(loc.id)}&k=${encodeURIComponent(code)}`
        : `${clnBaseUrl()}worker-clean.html?c=${encodeURIComponent(cid)}&patrol=${encodeURIComponent(loc.id)}&k=${encodeURIComponent(code)}`;
      out.push({ label: "打卡", url });
    }
    return out;
  }

  async function ensureQrcode() {
    if (typeof window.qrcode === "function") return true;
    try { await loadScriptOnce("js/qrcode-generator.js?v=1"); } catch (e) { console.warn("qrcode loader failed", e); }
    return typeof window.qrcode === "function";
  }
  function qrSvg(text, size) {
    const fn = window.qrcode;
    if (typeof fn !== "function") return `<div class="wc-empty">QR 元件未載入</div>`;
    try {
      const qr = fn(0, "M");
      qr.addData(String(text || ""));
      qr.make();
      const count = qr.getModuleCount();
      const quiet = 2;
      const total = count + quiet * 2;
      let path = "";
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.isDark(r, c)) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
        }
      }
      const px = Number(size) || 170;
      return `<svg viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code" style="width:${px}px;height:${px}px;background:#fff;display:block;margin:0 auto;"><path d="${path}" fill="#111827"/></svg>`;
    } catch (e) {
      console.warn("qr build failed", e);
      return `<div class="wc-empty">QR 產生失敗</div>`;
    }
  }

  /* 列印視窗（同時可另存為 PDF） */
  function openPrintWindow(title, subtitle, bodyHtml) {
    const w = window.open("", "_blank");
    if (!w) { toast("請允許彈出視窗以列印 / 匯出 PDF", true); return; }
    const css = `
      *{box-sizing:border-box;}
      body{font-family:"Microsoft JhengHei","PingFang TC","Noto Sans TC",system-ui,sans-serif;margin:20px;color:#111827;background:#fff;}
      h1{font-size:20px;margin:0 0 4px;}
      .sub{color:#6b7280;font-size:12px;margin-bottom:14px;}
      .toolbar{margin-bottom:16px;}
      .toolbar button{padding:8px 18px;border-radius:8px;border:1px solid #d32f2f;background:#d32f2f;color:#fff;font-weight:800;cursor:pointer;font-size:13px;}
      .qrwrap{display:flex;flex-wrap:wrap;gap:14px;}
      .qrbox{page-break-inside:avoid;border:1px dashed #9ca3af;border-radius:10px;padding:12px;text-align:center;width:226px;}
      .qrbox .nm{font-weight:900;font-size:14px;margin-bottom:8px;}
      .qrbox .zt{font-size:11px;color:#6b7280;margin-top:6px;word-break:break-all;}
      .qrbox .nt{margin-top:8px;font-size:11px;color:#374151;text-align:left;white-space:pre-wrap;}
      @page{size:A4 portrait;margin:12mm;}
      @media print{.toolbar{display:none;}body{margin:0;}}
    `;
    w.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"/><title>${esc(title || "")}</title><style>${css}</style></head><body>
      <div class="toolbar"><button type="button" onclick="window.print()">列印 / 匯出 PDF</button></div>
      <h1>${esc(title || "")}</h1>
      <div class="sub">${esc(subtitle || "")}</div>
      ${bodyHtml || ""}
    </body></html>`);
    w.document.close();
  }

  function settingsLocRow(loc) {
    const on = loc.enabled !== false;
    const n = clnQrTargets(loc).length;
    return `
      <div class="wc-item">
        <div class="row1">
          <div class="loc">${esc(loc.name || "未命名位置")}${loc.zone ? `<span style="font-size:14px;color:var(--wc-muted);font-weight:800;margin-left:6px;">${esc(loc.zone)}</span>` : ""}</div>
          <span class="wc-tag ${on ? "done" : ""}">${on ? "啟用" : "停用"}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px;">${clnKindTag(kindOf(loc))}</div>
        <div class="note">代碼 ${esc(loc.code || "—")}　· 排序 ${esc(loc.order == null ? 0 : loc.order)}　· 格位 (${esc(Number(loc.gridX) || 0)}, ${esc(Number(loc.gridY) || 0)})</div>
        <div class="note">清潔重點：${esc(pointsOf(loc).join("、"))}（${pointModeOf(loc) === "single" ? "單選" : "複選"}）　· 頻率：${esc(freqText(loc))}</div>
        ${loc.note ? `<div class="note">注意事項：${esc(loc.note)}</div>` : ""}
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
          <button class="wc-btn-sm" type="button" data-loc-set="${esc(loc.id)}">設定</button>
          <button class="wc-btn-sm" type="button" data-loc-qr="${esc(loc.id)}">QR code${n > 1 ? "（2）" : ""}</button>
          <button class="wc-btn-sm" type="button" data-loc-edit="${esc(loc.id)}">編輯</button>
          <button class="wc-btn-sm danger" type="button" data-loc-del="${esc(loc.id)}">刪除</button>
        </div>
      </div>`;
  }

  function renderSettings() {
    if (state.mode === "supervise") { renderSuperviseSettings(); return; }
    const root = cleanHost();
    const list = state.locations.slice().sort((a, b) => {
      const za = String(a.zone || ""); const zb = String(b.zone || "");
      if (za !== zb) return za.localeCompare(zb, "zh-Hant-TW");
      return (Number(a.order) || 0) - (Number(b.order) || 0);
    });
    root.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div>
            <h2>${esc(modeLabel())}位置設定</h2>
            <p>與社區管理後台同步；每個位置都有專屬 QR code。</p>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
          <button class="wc-btn primary" type="button" id="wcLocAdd" style="width:auto;flex:0 0 auto;padding:9px 14px;font-size:14px;">＋ 新增位置</button>
          ${list.length ? `<button class="wc-btn ghost" type="button" id="wcLocPrint" style="width:auto;flex:0 0 auto;padding:9px 14px;font-size:14px;">列印全部 QR code</button>` : ""}
        </div>
        <div style="font-size:13px;color:var(--wc-muted);font-weight:700;margin-top:8px;">設定通報位置與打卡位置；QR code 供住戶通報及${esc(modeLabel())}人員打卡使用。</div>
        <div style="margin-top:12px;">
          ${list.length ? `<div class="wc-list">${list.map(settingsLocRow).join("")}</div>` : `<div class="wc-empty">尚未設定${esc(modeLabel())}位置，請新增或由社區管理員設定。</div>`}
        </div>
      </section>
    `;
    const add = root.querySelector("#wcLocAdd");
    if (add) add.onclick = () => openLocEditModal(null);
    const pr = root.querySelector("#wcLocPrint");
    if (pr) pr.onclick = () => printAllQr();
    root.querySelectorAll("[data-loc-edit]").forEach((b) => { b.onclick = () => openLocEditModal(findLoc(b.getAttribute("data-loc-edit"))); });
    root.querySelectorAll("[data-loc-set]").forEach((b) => { b.onclick = () => openLocSettingModal(findLoc(b.getAttribute("data-loc-set"))); });
    root.querySelectorAll("[data-loc-qr]").forEach((b) => { b.onclick = () => openLocQrModal(findLoc(b.getAttribute("data-loc-qr"))); });
    root.querySelectorAll("[data-loc-del]").forEach((b) => { b.onclick = () => deleteLocation(b.getAttribute("data-loc-del")); });
  }

  /* 督勤打卡點的代號：<社區代號>_Check（社區代號＝communities.username） */
  function superviseCheckCode() {
    const code = String(state.communityCode || "").trim();
    return code ? `${code}_Check` : "";
  }
  /* 取得社區代號（communities.username）；尚未解析時向資料庫查詢一次 */
  async function ensureCommunityCode() {
    if (String(state.communityCode || "").trim()) return state.communityCode;
    const cid = String(state.communityId || "").trim();
    if (!cid || cid === "default") return "";
    try {
      const snap = await db.collection("communities").doc(cid).get();
      if (snap && snap.exists) state.communityCode = String((snap.data() || {}).username || "").trim();
    } catch (e) { console.warn("load community code failed", e); }
    return state.communityCode;
  }
  /* 每個社區預設一個督勤打卡點；進入督勤模組時自動建立（文件 ID 固定為 SUPERVISE_CHECK_ID） */
  async function ensureSuperviseCheckpoint() {
    if (state.mode !== "supervise") return;
    const cid = String(state.communityId || "").trim();
    if (!cid || cid === "default") return;
    await ensureCommunityCode();
    const code = superviseCheckCode();
    if (!code) return;
    const ref = locationsRef().doc(SUPERVISE_CHECK_ID);
    try {
      const snap = await ref.get();
      const d = snap && snap.exists ? (snap.data() || {}) : null;
      if (d) {
        if (String(d.code || "") !== code || String(d.name || "") !== code || kindOf(d) !== "patrol" || d.enabled === false) {
          await ref.set({ name: code, code, kind: "patrol", enabled: true, updatedAt: serverTs() }, { merge: true });
        }
        return;
      }
      await ref.set({
        name: code,
        code,
        kind: "patrol",
        enabled: true,
        order: 0,
        zone: "",
        gridX: 0,
        gridY: 0,
        note: "",
        points: ["督勤"],
        pointMode: "multi",
        freq: { type: "day", times: 1, days: 1 },
        createdAt: serverTs(),
        updatedAt: serverTs(),
      }, { merge: true });
    } catch (e) { console.warn("ensure supervise checkpoint failed", e); }
  }
  /* 督勤「設定」子分頁：顯示該社區預設的固定督勤打卡點（不提供新增／刪除） */
  function renderSuperviseSettings() {
    const root = cleanHost();
    const code = superviseCheckCode();
    const loc = state.locations.find((x) => String(x.id) === SUPERVISE_CHECK_ID) || null;
    root.innerHTML = `
      <section class="wc-card">
        <div class="hd">
          <div>
            <h2>督勤打卡設定</h2>
            <p>每個社區預設一個督勤打卡點，代號為「${esc(code || "—")}」。</p>
          </div>
        </div>
        <div style="font-size:13px;color:var(--wc-muted);font-weight:700;margin-top:8px;">幹部至各社區查勤時，掃描此 QR code 或感應 NFC 完成督勤打卡。</div>
        <div style="margin-top:12px;">
          ${loc ? `
          <div class="wc-item">
            <div class="row1">
              <div class="loc">${esc(loc.name || code || "督勤打卡點")}</div>
              <span class="wc-tag ${loc.enabled !== false ? "done" : ""}">${loc.enabled !== false ? "啟用" : "停用"}</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px;">${clnKindTag(kindOf(loc))}</div>
            <div class="note">代號 ${esc(loc.code || "—")}</div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">
              <button class="wc-btn-sm" type="button" data-loc-qr="${esc(loc.id)}">QR code</button>
            </div>
          </div>` : `<div class="wc-empty">督勤打卡點建立中…</div>`}
        </div>
      </section>
    `;
    root.querySelectorAll("[data-loc-qr]").forEach((b) => { b.onclick = () => openLocQrModal(findLoc(b.getAttribute("data-loc-qr"))); });
  }

  function openLocEditModal(loc) {
    const isEdit = Boolean(loc);
    const k = isEdit ? kindOf(loc) : "report";
    const m = openModal(`
      <div class="wc-modalhd"><h3>${isEdit ? "編輯" : "新增"}${esc(modeLabel())}位置</h3></div>
      <div class="wc-modalbd">
        <div class="wc-field"><label>位置名稱 *</label><input type="text" id="wcLocName" value="${esc(isEdit ? (loc.name || "") : "")}" placeholder="例如：一樓大廳"></div>
        <div class="wc-field"><label>用途</label><select id="wcLocKind">${CLN_KIND_OPTIONS.map((o) => `<option value="${o.key}"${k === o.key ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select></div>
        <div class="wc-field"><label>區域</label><input type="text" id="wcLocZone" value="${esc(isEdit ? (loc.zone || "") : "")}" placeholder="例如：1F / B1"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          <div class="wc-field"><label>排序</label><input type="number" id="wcLocOrder" value="${esc(isEdit ? (loc.order == null ? 0 : loc.order) : (state.locations.length + 1) * 10)}"></div>
          <div class="wc-field"><label>地圖格位 X（欄）</label><input type="number" min="0" id="wcLocGx" value="${esc(isEdit ? (Number(loc.gridX) || 0) : 0)}"></div>
        </div>
        <div class="wc-field"><label>地圖格位 Y（列）</label><input type="number" min="0" id="wcLocGy" value="${esc(isEdit ? (Number(loc.gridY) || 0) : 0)}"></div>
        <div class="wc-field"><label>注意事項</label><textarea id="wcLocNote" placeholder="例如：含垃圾分類區，請留意資源回收時段">${esc(isEdit ? (loc.note || "") : "")}</textarea></div>
        <div class="wc-field"><label>位置代碼（QR code）</label><input type="text" id="wcLocCode" value="${esc(isEdit ? (loc.code || "") : "")}" placeholder="留空將自動產生 8 碼" style="letter-spacing:1px;text-transform:uppercase;"></div>
        <label style="display:flex;align-items:center;gap:8px;font-size:14px;font-weight:800;"><input type="checkbox" id="wcLocEnabled"${(!isEdit || loc.enabled !== false) ? " checked" : ""}> 啟用</label>
      </div>
      <div class="wc-modalfoot">
        <button class="wc-btn ghost" type="button" data-cancel="1">取消</button>
        <button class="wc-btn primary" type="button" data-ok="1">${isEdit ? "儲存" : "建立"}</button>
      </div>
    `);
    const q = (s) => m.card.querySelector(s);
    q("[data-cancel]").onclick = m.close;
    const ok = q("[data-ok]");
    ok.onclick = async () => {
      const name = String(q("#wcLocName").value || "").trim();
      if (!name) { toast("請輸入位置名稱", true); return; }
      const payload = {
        name,
        kind: String(q("#wcLocKind").value || "report"),
        zone: String(q("#wcLocZone").value || "").trim(),
        order: Number(q("#wcLocOrder").value) || 0,
        gridX: Number(q("#wcLocGx").value) || 0,
        gridY: Number(q("#wcLocGy").value) || 0,
        note: String(q("#wcLocNote").value || "").trim(),
        code: String(q("#wcLocCode").value || "").trim().toUpperCase() || genLocCode(8),
        enabled: !!q("#wcLocEnabled").checked,
        updatedAt: serverTs(),
      };
      ok.disabled = true;
      ok.textContent = "儲存中…";
      try {
        if (isEdit) await locationsRef().doc(String(loc.id)).set(payload, { merge: true });
        else { payload.createdAt = serverTs(); payload.points = ["清潔"]; payload.pointMode = "multi"; payload.freq = { type: "day", times: 1, days: 1 }; await locationsRef().add(payload); }
        m.close();
        toast(isEdit ? "已更新位置" : "已新增位置");
      } catch (e) {
        console.warn("save location failed", e);
        toast("儲存失敗：請確認權限或網路後再試", true);
        ok.disabled = false;
        ok.textContent = isEdit ? "儲存" : "建立";
      }
    };
  }

  /* 清潔設定：清潔重點（單／複選）與頻率 */
  function openLocSettingModal(loc) {
    if (!loc) return;
    let points = pointsOf(loc).slice();
    const mode0 = pointModeOf(loc);
    const f0 = freqOf(loc);
    const pointChip = (p) => {
      const on = points.indexOf(p) >= 0;
      return `<button type="button" data-set-point="${esc(p)}" style="padding:8px 12px;border-radius:999px;border:1px solid ${on ? "var(--wc-red)" : "var(--wc-line)"};background:${on ? "#fee2e2" : "#fff"};color:${on ? "#b91c1c" : "#374151"};font-weight:900;font-size:14px;cursor:pointer;font-family:inherit;">${on ? "✓ " : ""}${esc(p)}</button>`;
    };
    const m = openModal(`
      <div class="wc-modalhd"><h3>清潔設定｜${esc(loc.name || "未命名位置")}</h3></div>
      <div class="wc-modalbd">
        <div style="display:grid;gap:8px;">
          <div style="font-weight:900;font-size:14px;">清潔重點<span style="color:var(--wc-muted);font-weight:700;">（預設：清潔）</span></div>
          <div id="wcSetPts" style="display:flex;flex-wrap:wrap;gap:8px;"></div>
          <div style="display:flex;gap:8px;">
            <input id="wcSetNewPt" type="text" placeholder="新增項目，例如：飲水機擦拭" style="flex:1;min-width:0;padding:11px 12px;border-radius:12px;border:1px solid var(--wc-line);font-weight:800;font-family:inherit;font-size:15px;">
            <button class="wc-btn-sm" type="button" id="wcSetAddPt" style="margin-top:0;width:auto;flex:0 0 auto;">新增</button>
          </div>
          <div style="font-size:13px;color:var(--wc-muted);font-weight:700;">這些項目會出現在掃碼後的勾選視窗。</div>
        </div>
        <div style="display:grid;gap:8px;margin-top:14px;">
          <div style="font-weight:900;font-size:14px;">清潔人員勾選方式</div>
          <div style="display:flex;gap:18px;flex-wrap:wrap;">
            <label style="display:flex;align-items:center;gap:8px;font-weight:800;"><input type="radio" name="wcSetMode" value="single"${mode0 === "single" ? " checked" : ""}> 單選</label>
            <label style="display:flex;align-items:center;gap:8px;font-weight:800;"><input type="radio" name="wcSetMode" value="multi"${mode0 === "multi" ? " checked" : ""}> 複選</label>
          </div>
        </div>
        <div style="display:grid;gap:8px;margin-top:14px;">
          <div style="font-weight:900;font-size:14px;">清潔頻率</div>
          <div style="display:flex;gap:18px;flex-wrap:wrap;">
            <label style="display:flex;align-items:center;gap:8px;font-weight:800;"><input type="radio" name="wcSetFreq" value="day"${f0.type === "day" ? " checked" : ""}> 一日多次</label>
            <label style="display:flex;align-items:center;gap:8px;font-weight:800;"><input type="radio" name="wcSetFreq" value="span"${f0.type === "span" ? " checked" : ""}> 多日一次</label>
          </div>
          <div id="wcSetFreqDay" style="display:${f0.type === "day" ? "flex" : "none"};align-items:center;gap:8px;font-weight:800;flex-wrap:wrap;">
            每 1 日 <input id="wcSetTimes" type="number" min="1" max="48" value="${f0.times}" style="width:84px;text-align:center;padding:9px 10px;border-radius:10px;border:1px solid var(--wc-line);font-weight:800;font-family:inherit;"> 次
          </div>
          <div id="wcSetFreqSpan" style="display:${f0.type === "span" ? "flex" : "none"};align-items:center;gap:8px;font-weight:800;flex-wrap:wrap;">
            每 <input id="wcSetDays" type="number" min="1" max="365" value="${f0.days}" style="width:84px;text-align:center;padding:9px 10px;border-radius:10px;border:1px solid var(--wc-line);font-weight:800;font-family:inherit;"> 日 1 次
          </div>
        </div>
      </div>
      <div class="wc-modalfoot">
        <button class="wc-btn ghost" type="button" data-cancel="1">取消</button>
        <button class="wc-btn primary" type="button" data-ok="1">儲存設定</button>
      </div>
    `);
    const q = (s) => m.card.querySelector(s);
    const ptsBox = q("#wcSetPts");
    const renderPts = () => {
      const all = Array.from(new Set(CLN_POINT_OPTIONS.concat(points)));
      ptsBox.innerHTML = all.map(pointChip).join("");
      ptsBox.querySelectorAll("[data-set-point]").forEach((b) => {
        b.onclick = () => {
          const p = String(b.getAttribute("data-set-point") || "");
          const i = points.indexOf(p);
          if (i >= 0) points.splice(i, 1); else points.push(p);
          renderPts();
        };
      });
    };
    renderPts();
    q("#wcSetAddPt").onclick = () => {
      const inp = q("#wcSetNewPt");
      const v = String(inp.value || "").trim();
      if (!v) { toast("請輸入清潔重點名稱", true); return; }
      if (points.indexOf(v) < 0) points.push(v);
      inp.value = "";
      renderPts();
    };
    m.card.querySelectorAll('input[name="wcSetFreq"]').forEach((r) => {
      r.onchange = () => {
        const sel = q('input[name="wcSetFreq"]:checked');
        const isDay = !sel || sel.value === "day";
        q("#wcSetFreqDay").style.display = isDay ? "flex" : "none";
        q("#wcSetFreqSpan").style.display = isDay ? "none" : "flex";
      };
    });
    q("[data-cancel]").onclick = m.close;
    const ok = q("[data-ok]");
    ok.onclick = async () => {
      const modeEl = q('input[name="wcSetMode"]:checked');
      const freqEl = q('input[name="wcSetFreq"]:checked');
      const payload = {
        points: points.length ? points : ["清潔"],
        pointMode: modeEl && modeEl.value === "single" ? "single" : "multi",
        freq: {
          type: freqEl && freqEl.value === "span" ? "span" : "day",
          times: Math.max(1, Number(q("#wcSetTimes").value) || 1),
          days: Math.max(1, Number(q("#wcSetDays").value) || 1),
        },
        updatedAt: serverTs(),
      };
      ok.disabled = true;
      ok.textContent = "儲存中…";
      try {
        await locationsRef().doc(String(loc.id)).set(payload, { merge: true });
        m.close();
        toast("已更新清潔設定");
      } catch (e) {
        console.warn("save location setting failed", e);
        toast("儲存失敗：請確認權限或網路後再試", true);
        ok.disabled = false;
        ok.textContent = "儲存設定";
      }
    };
  }

  async function openLocQrModal(loc) {
    if (!loc) return;
    if (!(await ensureQrcode())) { toast("QR 元件載入失敗，請檢查網路後重試", true); return; }
    const targets = clnQrTargets(loc);
    const m = openModal(`
      <div class="wc-modalhd"><h3>QR code｜${esc(loc.name || "未命名位置")}</h3></div>
      <div class="wc-modalbd">
        <div style="font-size:13px;color:var(--wc-muted);font-weight:700;margin-bottom:10px;">位置代碼：<b style="letter-spacing:1px;">${esc(loc.code || "—")}</b>　區域：${esc(loc.zone || "未分區")}</div>
        ${targets.length === 0 ? `<div class="wc-empty">此位置尚未設定用途</div>`
          : `<div style="display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));">${targets.map((t) => `
              <div style="padding:12px;border-radius:14px;border:1px dashed var(--wc-line);text-align:center;">
                <div style="font-weight:900;font-size:14px;margin-bottom:8px;">${esc(t.label)}</div>
                ${qrSvg(t.url, 170)}
                <div style="margin-top:6px;font-size:13px;color:var(--wc-muted);font-weight:800;letter-spacing:1px;">${esc(loc.code || "")}</div>
                <div style="margin-top:4px;font-size:11px;color:#9ca3af;word-break:break-all;">${esc(t.url)}</div>
              </div>`).join("")}</div>`}
        ${loc.note ? `<div style="margin-top:12px;padding:10px 12px;border-radius:12px;background:#f9fafb;border:1px solid var(--wc-line);"><div style="font-weight:900;font-size:13px;margin-bottom:4px;">注意事項</div><div style="font-size:14px;color:#374151;white-space:pre-wrap;">${esc(loc.note)}</div></div>` : ""}
      </div>
      <div class="wc-modalfoot">
        <button class="wc-btn ghost" type="button" data-cancel="1">關閉</button>
        <button class="wc-btn" type="button" data-print="1">列印 QR code</button>
        <button class="wc-btn primary" type="button" data-copy="1">複製連結</button>
      </div>
    `);
    m.card.querySelector("[data-cancel]").onclick = m.close;
    const pb = m.card.querySelector("[data-print]");
    if (pb) pb.onclick = () => printQrLabels([loc]);
    m.card.querySelector("[data-copy]").onclick = async () => {
      try { await navigator.clipboard.writeText(targets.map((t) => `${t.label}：${t.url}`).join("\n")); toast("已複製連結"); }
      catch { toast("複製失敗，請手動複製", true); }
    };
  }

  async function deleteLocation(id) {
    if (!id) return;
    if (!window.confirm("確定要刪除這個清潔位置？（QR code 將同時失效）")) return;
    try {
      await locationsRef().doc(String(id)).delete();
      toast("已刪除");
    } catch (e) {
      console.warn("delete location failed", e);
      toast("刪除失敗：請確認權限或網路後再試", true);
    }
  }

  function buildQrLabelsHtml(locs) {
    return `<div class="qrwrap">${locs.map((loc) => clnQrTargets(loc).map((t) => `
      <div class="qrbox">
        <div class="nm">${esc(loc.name || "未命名位置")}</div>
        ${qrSvg(t.url, 150)}
        <div class="zt">${esc(t.label)}　代碼 ${esc(loc.code || "")}</div>
        <div class="zt">${esc(t.url)}</div>
        ${loc.note ? `<div class="nt">${esc(loc.note)}</div>` : ""}
      </div>`).join("")).join("")}</div>`;
  }
  function printQrLabels(locs) {
    if (!locs.length) { toast("尚無位置可列印", true); return; }
    openPrintWindow("清潔位置 QR code", `社區：${state.communityName || state.communityId || ""}　列印時間：${fmtDateTime(new Date())}`, buildQrLabelsHtml(locs));
  }
  async function printAllQr() {
    if (!(await ensureQrcode())) { toast("QR 元件載入失敗，請檢查網路後重試", true); return; }
    printQrLabels(state.locations.filter((l) => l.enabled !== false));
  }

  /* ---------- 掃描結果：提示音 ＋ 畫面提示 ---------- */
  /* 以 WebAudio 依序播放音階，無需額外音檔 */
  function playScanTone(steps, type) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      let t = ctx.currentTime;
      (steps || []).forEach((s) => {
        const osc = ctx.createOscillator();
        osc.type = type || "sine";
        osc.frequency.setValueAtTime(s.f, t);
        osc.connect(gain);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.3, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + s.d);
        osc.start(t);
        osc.stop(t + s.d);
        t += s.d + 0.02;
      });
      window.setTimeout(() => { try { ctx.close(); } catch {} }, (t - ctx.currentTime) * 1000 + 120);
    } catch (e) { console.warn("scan tone failed", e); }
  }

  /* 成功：高音上揚；失敗：低音下滑 */
  function playScanBeep() { playScanTone([{ f: 880, d: 0.1 }, { f: 1318, d: 0.14 }], "sine"); }
  function playScanErrorBeep() { playScanTone([{ f: 330, d: 0.16 }, { f: 220, d: 0.22 }], "square"); }

  /* 掃碼輔助框：正方形的四個直角（自行繪製，避免套件依畫面比例畫成矩形） */
  let scanFrameResize = null;

  function closeScanWrap() {
    if (scanFrameResize) { window.removeEventListener("resize", scanFrameResize); scanFrameResize = null; }
    const w = document.getElementById("wcScanWrap");
    if (w && w.parentNode) w.parentNode.removeChild(w);
  }

  /* 於掃碼畫面上覆蓋提示卡（kind: ok 綠／err 紅） */
  function showScanResult(kind, msg) {
    if (kind === "err") { playScanErrorBeep(); if (navigator.vibrate) { try { navigator.vibrate([60, 60, 60]); } catch {} } }
    else { playScanBeep(); if (navigator.vibrate) { try { navigator.vibrate(60); } catch {} } }
    const wrap = document.getElementById("wcScanWrap");
    if (!wrap || document.getElementById("wcScanOk")) return;
    const isErr = kind === "err";
    const box = document.createElement("div");
    box.id = "wcScanOk";
    box.style.cssText = `position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:0 24px;text-align:center;color:#fff;background:${isErr ? "rgba(220,38,38,.9)" : "rgba(16,185,129,.88)"};`;
    box.innerHTML = `
      <div style="width:78px;height:78px;border-radius:50%;background:rgba(255,255,255,.22);display:flex;align-items:center;justify-content:center;font-size:44px;line-height:1;">${isErr ? "&#10005;" : "&#10003;"}</div>
      <div style="font-size:19px;font-weight:900;">${esc(isErr ? "掃描失敗" : "掃描成功")}</div>
      ${isErr ? `<div style="font-size:15px;font-weight:800;opacity:.95;">${esc(msg || "")}</div>` : ""}
    `;
    wrap.appendChild(box);
  }

  /* 掃描完成後：先驗證是否為本社區打卡點，再顯示對應提示與後續流程 */
  function finishPatrolScan(text) {
    const v = validatePatrolCode(text);
    if (!v.ok) {
      showScanResult("err", v.msg);
      window.setTimeout(() => { closeScanWrap(); toast(v.msg, true); }, 1200);
      return;
    }
    showScanResult("ok");
    window.setTimeout(() => { closeScanWrap(); openPatrolConfirm(v.loc, "scan"); }, 650);
  }

  async function openScanModal() {
    if (typeof Html5Qrcode !== "function") {
      try {
        toast("載入掃碼元件中…");
        await loadScriptOnce("https://unpkg.com/html5-qrcode");
      } catch (e) {
        console.warn("load html5-qrcode failed", e);
        toast("掃碼元件載入失敗，請檢查網路後重試", true);
        return;
      }
      if (typeof Html5Qrcode !== "function") { toast("掃碼元件未載入，請重新整理", true); return; }
    }
    if (state.scanner) return;
    const wrap = document.createElement("div");
    wrap.id = "wcScanWrap";
    wrap.style.cssText = "position:fixed;inset:0;z-index:99997;background:#000;display:flex;flex-direction:column;";
    wrap.innerHTML = `
      <div style="flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:calc(10px + env(safe-area-inset-top,0px)) 14px 10px;background:#111827;color:#fff;">
        <div style="font-size:15px;font-weight:900;">掃描巡邏點 QR code</div>
        <button type="button" id="wcScanClose" style="border:1px solid rgba(255,255,255,.35);background:transparent;color:#fff;border-radius:999px;padding:7px 16px;font-size:15px;font-weight:900;cursor:pointer;">關閉</button>
      </div>
      <div id="wcReader" style="flex:1 1 auto;position:relative;background:#000;overflow:hidden;"></div>
      <div id="wcScanTip" style="flex:0 0 auto;padding:12px 14px calc(14px + env(safe-area-inset-bottom,0px));background:#111827;color:#d1d5db;font-size:14px;font-weight:700;text-align:center;">將巡邏點 QR code 置於畫面中央</div>
    `;
    document.body.appendChild(wrap);
    const close = () => { stopPatrolScan(); };
    const closeBtn = document.getElementById("wcScanClose");
    if (closeBtn) closeBtn.onclick = close;

    const scanner = new Html5Qrcode("wcReader", { verbose: false });
    state.scanner = scanner;

    const cfg = { fps: 12 };
    nwStartScannerWithFacing(scanner, cfg, async (text) => {
      if (!state.scanner) return;
      state.scanner = null;
      try { await scanner.stop(); } catch {}
      try { scanner.clear(); } catch {}
      finishPatrolScan(text);
    }, () => {}).then(() => {
      /* 相機啟動後才繪製輔助框，避免被套件清空容器時移除 */
      const readerEl = document.getElementById("wcReader");
      if (!readerEl || document.getElementById("wcScanFrame")) return;
      const frame = document.createElement("div");
      frame.id = "wcScanFrame";
      frame.innerHTML = '<span class="c lt"></span><span class="c rt"></span><span class="c lb"></span><span class="c rb"></span>';
      readerEl.appendChild(frame);
      scanFrameResize = () => {
        const s = Math.floor(Math.min(readerEl.clientWidth, readerEl.clientHeight) * 0.72);
        frame.style.width = s + "px";
        frame.style.height = s + "px";
      };
      scanFrameResize();
      window.addEventListener("resize", scanFrameResize);
    }).catch((err) => {
      console.warn("camera start failed", err);
      state.scanner = null;
      const tip = document.getElementById("wcScanTip");
      if (tip) { tip.textContent = "無法開啟相機，請確認已允許相機權限"; tip.style.color = "#fca5a5"; }
    });
  }

  function showDenied() {
    el.body.innerHTML = `<section class="wc-card"><div class="wc-empty">此帳號無清潔人員權限，請聯絡社區管理員。</div>
      <button class="wc-btn primary" type="button" id="btnDeniedOut">登出</button></section>`;
    const b = document.getElementById("btnDeniedOut");
    if (b) b.onclick = () => { auth.signOut().then(() => { location.href = "index.html"; }).catch(() => {}); };
  }

  /* ---------- 個人資訊彈窗（與社區前台一致） ---------- */
  function openProfileModal() {
    const modal = el.profileModal;
    if (!modal) return;
    /* 職務：帳號具明確職務時優先，否則顯示本頁角色（與上方標題一致） */
    const cat = String((state.profile && (state.profile.category || state.profile.role)) || "").trim();
    const roleLabel = (cat && cat !== "住戶" && cat !== "resident" && cat !== "停用") ? cat : "清潔人員";
    if (el.profileCommunity) el.profileCommunity.textContent = state.communityName || state.communityId || "—";
    if (el.profileRole) el.profileRole.textContent = roleLabel;
    if (el.profileName) el.profileName.textContent = state.userName || "—";
    const url = el.avatarImg && el.avatarImg.getAttribute("src") ? String(el.avatarImg.getAttribute("src")) : "";
    if (el.profileAvatarImg) {
      if (url) {
        el.profileAvatarImg.src = url;
        el.profileAvatarImg.style.display = "block";
        if (el.profileAvatar) el.profileAvatar.style.display = "none";
      } else {
        el.profileAvatarImg.removeAttribute("src");
        el.profileAvatarImg.style.display = "none";
        if (el.profileAvatar) {
          el.profileAvatar.style.display = "grid";
          el.profileAvatar.textContent = initial(state.userName, state.user && state.user.email);
        }
      }
    }
    modal.hidden = false;
    if (el.userChip) el.userChip.setAttribute("aria-expanded", "true");
    document.body.style.overflow = "hidden";
    fillProfileInfo();
  }

  /* 將原「設定」分頁內容填入個人資訊彈窗 */
  function fillProfileInfo() {
    const p = state.profile || {};
    const acc = document.getElementById("profileAccountText");
    if (acc) acc.textContent = String(p.username || (state.user && state.user.email) || "—");
    const phone = document.getElementById("profilePhoneText");
    if (phone) phone.textContent = String(p.phone || "—");
    const inEl = document.getElementById("profileInText");
    if (inEl) inEl.textContent = fmtTime(state.todayCheckin && state.todayCheckin.inAt);
    const outEl = document.getElementById("profileOutText");
    if (outEl) outEl.textContent = fmtTime(state.todayCheckin && state.todayCheckin.outAt);
  }

  function closeProfileModal() {
    const modal = el.profileModal;
    if (!modal) return;
    modal.hidden = true;
    if (el.userChip) el.userChip.setAttribute("aria-expanded", "false");
    document.body.style.overflow = "";
  }

  function bindProfileModal() {
    const modal = el.profileModal;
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
      if (e.key === "Escape" && el.profileModal && !el.profileModal.hidden) closeProfileModal();
    });
  }

  /* ---------- boot ---------- */
  function switchTab(t) {
    /* 「打卡」「通報」「紀錄」「設定」為「功能 → 清潔／巡邏／督勤」分頁下的子分頁 */
    const isGroup = (t === "patrol" || t === "patrolreport" || t === "clean" || t === "supervise");
    const key = isGroup ? "clean" : t;
    if (key !== "punch" && key !== "clean" && key !== "leave" && key !== "record" && key !== "course" && key !== "journal") return;
    if (isGroup) {
      const mode = (t === "patrol" || t === "patrolreport") ? "patrol" : (t === "supervise" ? "supervise" : "clean");
      if (state.mode !== mode) {
        state.mode = mode;
        state.reports = [];
        state.patrols = [];
        state.locations = [];
        if (embedRoot) startEmbedSubs();
        else if (el.body && el.nav && state.ready) startSubscriptions();
      }
      state.sub = "punch";
    }
    if (state.tab !== key) stopDutyTabs();
    state.tab = key;
    renderTab();
  }

  function init() {
    /* 內嵌模式（宿主頁為總幹事／秘書／保全／機電等）不執行整頁啟動 */
    if (!el.body || !el.nav) return;
    el.nav.querySelectorAll("[data-wc-tab]").forEach((b) => {
      b.onclick = () => switchTab(b.getAttribute("data-wc-tab"));
    });
    if (window.NwWorkerDuty && typeof window.NwWorkerDuty.bindFuncSheet === "function") {
      window.NwWorkerDuty.bindFuncSheet(el.nav, (k) => {
        if (k === "journal") switchTab("journal");
        else if (k === "clean") switchTab("clean");
        else if (k === "patrol") switchTab("patrol");
        else if (k === "supervise") switchTab("supervise");
      });
    }
    if (el.userChip) el.userChip.onclick = () => openProfileModal();
    bindProfileModal();

    auth.onAuthStateChanged(async (user) => {
      stopSubscriptions();
      if (!user) {
        const url = "index.html" + (activeCommunityId() ? `?c=${encodeURIComponent(activeCommunityId())}` : "");
        location.href = url;
        return;
      }
      state.user = user;
      await loadProfile(user);
      await resolveCommunity();
      if (!isAllowedWorker(state.profile, user)) { state.ready = false; showDenied(); return; }
      if (window.NwWorkerDuty && typeof window.NwWorkerDuty.bindCommunitySwitch === "function") {
        window.NwWorkerDuty.bindCommunitySwitch({ el: el.communityName, profile: state.profile, activeKey: state.communityId });
      }
      state.ready = true;
      try {
        const tabsMod = window.NwWorkerTabs;
        if (isSysAdmin()) {
          tabPerms = null; // 系統管理員：顯示全部分頁與子分頁
        } else if (tabsMod && typeof tabsMod.loadCached === "function") {
          tabPerms = await tabsMod.loadCached(db);
          applyStandalonePerms();
        }
      } catch (e) { console.warn("load worker tab permissions failed", e); }
      renderTab();
      startSubscriptions();
      migrateLegacyCheckins().catch(() => {});
    });
  }

  /* ---------- 內嵌 API：供其他工作人員頁的「功能 → 清潔／巡邏」使用 ---------- */
  function startEmbedSubs() {
    stopEmbedSubs();
    if (!state.communityId) return;
    state.reportsUnsub = reportsRef().orderBy("createdAt", "desc").limit(100).onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => list.push(Object.assign({ id: d.id }, d.data())));
      state.reports = list;
      refreshCleanGroup("report");
    }, (err) => {
      console.warn("reports listen failed", err);
      state.reports = [];
      refreshCleanGroup("report");
    });
    state.locationsUnsub = locationsRef().onSnapshot((snap) => {
      const list = [];
      snap.forEach((d) => list.push(Object.assign({ id: d.id }, d.data())));
      list.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
      state.locations = list;
      if (state.sub === "settings") refreshCleanGroup("settings");
      else refreshCleanGroup("punch");
      maybeAutoPatrol();
    }, (err) => console.warn("locations listen failed", err));
    watchPatrols(todayKey());
    flushPatrolQueue().catch(() => {});
    /* 督勤模組（內嵌路徑）：確保該社區的預設督勤打卡點存在 */
    if (state.mode === "supervise") ensureSuperviseCheckpoint();
  }
  function stopEmbedSubs() {
    [state.reportsUnsub, state.locationsUnsub, state.patrolsUnsub, state.recordUnsub].forEach((u) => { try { u && u(); } catch {} });
    state.reportsUnsub = state.locationsUnsub = state.patrolsUnsub = state.recordUnsub = null;
  }

  window.NwWorkerClean = {
    /* opts: { root, communityId, user, userName, communityName, profile, mode, sub, toast } */
    mount(opts) {
      const o = opts || {};
      const mode = (o.mode === "patrol" || o.mode === "supervise") ? o.mode : "clean";
      const subs = ["punch", "report", "record", "settings"];
      const sub = subs.includes(o.sub) ? o.sub : "punch";
      if (state.mode !== mode) { state.reports = []; state.patrols = []; state.locations = []; }
      embedCtx = o;
      embedRoot = o.root || null;
      state.tab = "clean";
      state.mode = mode;
      state.sub = sub;
      const nextCid = String(o.communityId || "");
      if (nextCid !== String(state.communityId || "")) state.communityCode = "";
      state.communityId = nextCid;
      state.user = o.user || null;
      state.profile = o.profile || {};
      state.userName = String(o.userName || state.userName || "").trim();
      state.communityName = String(o.communityName || state.communityName || "").trim();
      if (!state.communityName) ensureCommunityName().catch(() => {});
      if (!state.reportDate) state.reportDate = todayKey();
      renderCleanGroup();
      startEmbedSubs();
      try {
        const tabsMod = window.NwWorkerTabs;
        if (isSysAdmin()) {
          tabPerms = null; // 系統管理員：顯示全部分頁與子分頁
          if (state.tab === "clean") renderCleanGroup();
        } else if (tabsMod && typeof tabsMod.loadCached === "function") {
          tabsMod.loadCached(db).then((d) => {
            tabPerms = d;
            if (state.tab === "clean") renderCleanGroup();
          }).catch(() => {});
        }
      } catch (e) { console.warn("load worker tab permissions failed", e); }
    },
    unmount() {
      stopEmbedSubs();
      embedCtx = null;
      embedRoot = null;
      cleanPaneEl = null;
      state.tab = "";
      state.reports = [];
      state.locations = [];
      state.patrols = [];
    },
  };

  document.addEventListener("DOMContentLoaded", init);
  window.addEventListener("pagehide", () => { try { stopPatrolScan(); } catch {} stopDutyTabs(); stopSubscriptions(); });

  // PWA 由背景返回前景時，重新建立即時監聽，確保清潔通報等資料能即時同步
  function resumeSubscriptions() {
    if (!state.ready || !state.communityId) return;
    startSubscriptions();
    if (state.tab === "leave") renderTab();
    flushPatrolQueue().catch(() => {});
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resumeSubscriptions();
  });
  window.addEventListener("pageshow", (e) => { if (e && e.persisted) resumeSubscriptions(); });
  /* 網路恢復時，立即同步離線暫存的巡邏打卡 */
  window.addEventListener("online", () => { flushPatrolQueue().catch(() => {}); });
})();
