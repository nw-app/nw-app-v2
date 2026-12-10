/*
 * 課程系統模組（course）
 * 命名空間：window.NwCourse = { openManager, renderWorkerTab, DEFAULT_TABS }
 *
 * 用途：
 *   - 系統管理員於「社群管理」卡片點「課程」按鈕，開啟 80% 滿版彈窗，管理各社區課程。
 *   - 工作角色帳號（清潔／機電／總幹事／保全／秘書）於頁尾「課程」分頁上課、測驗與簽名。
 *
 * Firestore：
 *   communities/{cid}/courseConfig/config             分頁設定 { tabs: [{ key, label }] }
 *   communities/{cid}/courses/{id}                    課程（教材＋測驗）
 *   communities/{cid}/courseRecords/{uid}_{courseId}  學習紀錄（觀看時數／測驗分數／簽名）
 */
(function () {
  "use strict";

  const fbConfig = window.FIREBASE_CONFIG;
  if (!fbConfig) {
    console.error("Missing FIREBASE_CONFIG (course)");
    return;
  }
  try { firebase.initializeApp(fbConfig); } catch (e) { /* 已初始化 */ }
  const db = firebase.firestore();
  try {
    db.settings({
      experimentalAutoDetectLongPolling: true,
      experimentalForceLongPolling: true,
      useFetchStreams: false,
      ignoreUndefinedProperties: true,
    });
  } catch (e) { /* 忽略 */ }
  const FieldValue = firebase.firestore.FieldValue;

  const DEFAULT_TABS = [
    { key: "pre", label: "職前訓練" },
    { key: "edu", label: "教育訓練" },
    { key: "sop", label: "社區SOP" },
  ];

  /* ------------------------------------------------------------------ */
  /* 共用工具                                                            */
  /* ------------------------------------------------------------------ */
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function toMs(v) {
    if (!v) return 0;
    if (typeof v === "number") return v;
    if (typeof v === "object" && typeof v.toMillis === "function") return v.toMillis();
    if (typeof v === "object" && typeof v.seconds === "number") return v.seconds * 1000;
    const t = new Date(v);
    return isNaN(t.getTime()) ? 0 : t.getTime();
  }
  function fmtDate(v) {
    const ms = toMs(v);
    if (!ms) return "—";
    const d = new Date(ms);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function fmtDur(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    if (h) return h + "時" + m + "分";
    if (m) return m + "分" + ss + "秒";
    return ss + "秒";
  }
  function serverTs() { return FieldValue.serverTimestamp(); }

  /* ------------------------------------------------------------------ */
  /* Firestore 存取                                                      */
  /* ------------------------------------------------------------------ */
  const commDoc = (cid) => db.collection("communities").doc(String(cid));
  const configRef = (cid) => commDoc(cid).collection("courseConfig").doc("config");
  const coursesCol = (cid) => commDoc(cid).collection("courses");
  const recordsCol = (cid) => commDoc(cid).collection("courseRecords");
  const recId = (uid, courseId) => String(uid) + "_" + String(courseId);

  async function loadConfig(cid) {
    try {
      const snap = await configRef(cid).get();
      const d = snap && snap.exists ? (snap.data() || {}) : {};
      const tabs = Array.isArray(d.tabs) && d.tabs.length
        ? d.tabs
            .map((t) => ({ key: String((t && t.key) || "").trim(), label: String((t && t.label) || "").trim() }))
            .filter((t) => t.key && t.label)
        : DEFAULT_TABS.slice();
      return { tabs };
    } catch (e) {
      console.warn("load course config failed", e);
      return { tabs: DEFAULT_TABS.slice() };
    }
  }

  async function loadCourses(cid) {
    try {
      const snap = await coursesCol(cid).get();
      const list = [];
      snap.forEach((doc) => list.push(Object.assign({ id: doc.id }, doc.data() || {})));
      list.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) ||
        String(a.title || "").localeCompare(String(b.title || "")));
      return list;
    } catch (e) {
      console.warn("load courses failed", e);
      return [];
    }
  }

  async function loadRecords(cid) {
    try {
      const snap = await recordsCol(cid).get();
      const list = [];
      snap.forEach((doc) => list.push(Object.assign({ id: doc.id }, doc.data() || {})));
      list.sort((a, b) => toMs(b.lastViewedAt || b.updatedAt) - toMs(a.lastViewedAt || a.updatedAt));
      return list;
    } catch (e) {
      console.warn("load course records failed", e);
      return [];
    }
  }

  /* ------------------------------------------------------------------ */
  /* 教材呈現                                                            */
  /* ------------------------------------------------------------------ */
  /* 判斷影片來源：youtube / vimeo / direct（直連影音檔）/ other */
  function videoProvider(url) {
    const u = String(url || "").trim();
    let m = u.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
    if (m) return { kind: "youtube", id: m[1] };
    m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (m) return { kind: "vimeo", id: m[1] };
    if (/\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(u)) return { kind: "direct" };
    return { kind: "other" };
  }

  function materialHtml(course) {
    const type = course.type === "doc" ? "doc" : "video";
    const url = String(course.materialUrl || "").trim();
    const text = String(course.materialText || "").trim();
    if (type === "video") {
      if (!url) return '<div class="nwc-muted">尚未設定影片連結。</div>';
      const p = videoProvider(url);
      if (p.kind === "direct") return '<video class="nwc-video" controls playsinline preload="metadata" src="' + esc(url) + '"></video>';
      if (p.kind === "youtube") return '<div class="nwc-yt-wrap"><div id="nwcYtHost" data-nwc-ytid="' + esc(p.id) + '"></div></div>';
      if (p.kind === "vimeo") return '<iframe class="nwc-frame" data-nwc-vimeo="' + esc(p.id) + '" src="https://player.vimeo.com/video/' + esc(p.id) + '" allow="autoplay;fullscreen;picture-in-picture" allowfullscreen></iframe>';
      return '<iframe class="nwc-frame" src="' + esc(url) + '" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen></iframe>';
    }
    /* 文件 */
    if (url && /\.pdf(\?|#|$)/i.test(url)) return '<iframe class="nwc-frame" src="' + esc(url) + '"></iframe>';
    if (text) return '<div class="nwc-doctext">' + esc(text) + '</div>';
    if (url) return '<iframe class="nwc-frame" src="' + esc(url) + '"></iframe>';
    return '<div class="nwc-muted">尚未設定文件內容。</div>';
  }

  /* 載入 YouTube IFrame API（僅一次），就緒後呼叫 cb */
  function ensureYtApi(cb) {
    if (window.YT && window.YT.Player) { cb(); return; }
    window.__nwcYtCbs = window.__nwcYtCbs || [];
    window.__nwcYtCbs.push(cb);
    if (window.__nwcYtLoading) return;
    window.__nwcYtLoading = true;
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = function () {
      if (typeof prev === "function") { try { prev(); } catch (e) {} }
      const list = window.__nwcYtCbs || [];
      window.__nwcYtCbs = [];
      list.forEach(function (f) { try { f(); } catch (e) {} });
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(s);
  }

  /* 載入 Vimeo Player API（僅一次），就緒後呼叫 cb */
  function ensureVimeoApi(cb) {
    if (window.Vimeo && window.Vimeo.Player) { cb(); return; }
    window.__nwcVimeoCbs = window.__nwcVimeoCbs || [];
    window.__nwcVimeoCbs.push(cb);
    if (window.__nwcVimeoLoading) return;
    window.__nwcVimeoLoading = true;
    const s = document.createElement("script");
    s.src = "https://player.vimeo.com/api/player.js";
    s.onload = function () {
      const list = window.__nwcVimeoCbs || [];
      window.__nwcVimeoCbs = [];
      list.forEach(function (f) { try { f(); } catch (e) {} });
    };
    document.head.appendChild(s);
  }

  function typeBadge(course) {
    return course.type === "doc"
      ? '<span class="nwc-badge doc">文件</span>'
      : '<span class="nwc-badge">線上影片</span>';
  }

  /* ------------------------------------------------------------------ */
  /* 樣式注入（管理端與員工端共用）                                       */
  /* ------------------------------------------------------------------ */
  const STYLE_ID = "nwCourseStyle";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = [
      /* 管理端彈窗 */
      ".nwc-modal{position:fixed;inset:0;z-index:9998;display:flex;align-items:center;justify-content:center;}",
      ".nwc-modal[hidden]{display:none;}",
      ".nwc-backdrop{position:absolute;inset:0;background:rgba(17,24,39,.5);}",
      ".nwc-dialog{position:relative;width:80vw;height:80vh;max-width:80vw;max-height:80vh;background:#fff;border-radius:18px;box-shadow:0 30px 80px rgba(0,0,0,.35);display:flex;flex-direction:column;overflow:hidden;}",
      "@media (max-width:900px){.nwc-dialog{width:94vw;height:92vh;max-width:94vw;max-height:92vh;}}",
      ".nwc-hd{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(17,24,39,.08);background:#fff;flex:0 0 auto;}",
      ".nwc-hd-title{font-weight:900;color:#111827;white-space:nowrap;}",
      ".nwc-tabs{display:flex;gap:8px;overflow-x:auto;flex:1;min-width:0;}",
      ".nwc-tabs::-webkit-scrollbar{display:none;}",
      ".nwc-tab{height:36px;padding:0 14px;border-radius:12px;border:1px solid transparent;background:transparent;color:rgba(31,41,55,.78);font-weight:900;cursor:pointer;white-space:nowrap;flex-shrink:0;}",
      ".nwc-tab[aria-selected='true']{background:#f1f5f9;border-color:rgba(17,24,39,.12);color:rgba(31,41,55,.95);}",
      ".nwc-x{width:38px;height:38px;border-radius:12px;border:1px solid rgba(17,24,39,.12);background:#fff;font-size:22px;line-height:1;cursor:pointer;color:#374151;flex:0 0 auto;}",
      ".nwc-body{flex:1;min-height:0;overflow:auto;padding:16px;background:#f8fafc;}",
      ".nwc-btn{height:38px;padding:0 14px;border-radius:12px;border:1px solid rgba(17,24,39,.14);background:#fff;font-weight:800;cursor:pointer;color:#1f2937;}",
      ".nwc-btn:hover{background:rgba(17,24,39,.04);}",
      ".nwc-btn.primary{background:#d32f2f;border-color:#d32f2f;color:#fff;}",
      ".nwc-btn.primary:hover{background:#b71c1c;}",
      ".nwc-btn:disabled{opacity:.5;cursor:not-allowed;}",
      ".nwc-btn.sm{height:32px;padding:0 10px;font-size:13px;}",
      ".nwc-card{background:#fff;border:1px solid rgba(17,24,39,.08);border-radius:14px;padding:14px;margin-bottom:12px;box-shadow:0 6px 18px rgba(17,24,39,.04);}",
      ".nwc-row{display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap;}",
      ".nwc-title{font-weight:900;color:#111827;}",
      ".nwc-muted{color:rgba(31,41,55,.6);font-size:13px;}",
      ".nwc-badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:800;background:#eef2ff;color:#3730a3;margin-left:6px;}",
      ".nwc-badge.doc{background:#ecfdf5;color:#065f46;}",
      ".nwc-badge.ok{background:#dcfce7;color:#166534;}",
      ".nwc-badge.warn{background:#fef3c7;color:#92400e;}",
      ".nwc-ed{display:flex;flex-direction:column;gap:12px;}",
      ".nwc-field{display:flex;flex-direction:column;gap:6px;}",
      ".nwc-field > label{font-size:13px;font-weight:800;color:rgba(31,41,55,.75);}",
      ".nwc-field input[type='text'],.nwc-field input[type='number'],.nwc-field select,.nwc-field textarea{width:100%;box-sizing:border-box;border:1px solid rgba(17,24,39,.16);border-radius:10px;padding:9px 10px;font:inherit;color:#111827;background:#fff;}",
      ".nwc-sec{display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:900;color:#111827;margin-top:4px;}",
      ".nwc-q{border:1px solid rgba(17,24,39,.12);border-radius:12px;padding:12px;margin-bottom:10px;background:#fff;display:flex;flex-direction:column;gap:8px;}",
      ".nwc-q-hd{display:flex;align-items:center;justify-content:space-between;font-weight:800;color:#374151;font-size:13px;}",
      ".nwc-opt{display:flex;align-items:center;gap:8px;margin-top:4px;}",
      ".nwc-opt input[type='text']{flex:1;min-width:0;border:1px solid rgba(17,24,39,.16);border-radius:10px;padding:8px 10px;font:inherit;}",
      ".nwc-tbl{width:100%;border-collapse:collapse;background:#fff;}",
      ".nwc-tbl th,.nwc-tbl td{border-bottom:1px solid rgba(17,24,39,.08);padding:9px 10px;text-align:left;font-size:13px;white-space:nowrap;}",
      ".nwc-tbl th{background:#f8fafc;font-weight:900;color:#374151;}",
      ".nwc-rec-tabs{display:flex;gap:8px;overflow-x:auto;padding-bottom:8px;margin-bottom:8px;}",
      ".nwc-rec-tabs::-webkit-scrollbar{display:none;}",
      ".nwc-rec-chip{height:32px;padding:0 14px;border-radius:999px;border:1px solid rgba(17,24,39,.14);background:#fff;font-weight:800;font-size:13px;white-space:nowrap;cursor:pointer;color:#374151;flex-shrink:0;}",
      ".nwc-rec-chip[aria-selected='true']{background:#d32f2f;border-color:#d32f2f;color:#fff;}",
      ".nwc-av-cell{width:52px;}",
      ".nwc-av{width:36px;height:36px;border-radius:50%;border:0;padding:0;overflow:hidden;cursor:pointer;background:linear-gradient(135deg,#d32f2f,#b71c1c);color:#fff;font-weight:900;font-size:14px;display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;}",
      ".nwc-av img{width:100%;height:100%;object-fit:cover;display:block;}",
      /* 員工端頁籤 */
      ".nwc-worker{display:flex;flex-direction:column;gap:12px;}",
      ".nwc-wtabs{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px;}",
      ".nwc-wtabs::-webkit-scrollbar{display:none;}",
      ".nwc-wchip{height:34px;padding:0 14px;border-radius:999px;border:1px solid rgba(17,24,39,.14);background:#fff;font-weight:800;white-space:nowrap;cursor:pointer;color:#374151;flex-shrink:0;}",
      ".nwc-wchip[aria-selected='true']{background:#d32f2f;border-color:#d32f2f;color:#fff;}",
      ".nwc-wcard{background:#fff;border:1px solid rgba(17,24,39,.08);border-radius:14px;padding:14px;box-shadow:0 6px 18px rgba(17,24,39,.04);cursor:pointer;}",
      ".nwc-wcard .t{font-weight:900;color:#111827;display:flex;align-items:center;gap:6px;flex-wrap:wrap;}",
      ".nwc-wcard .s{display:flex;flex-wrap:wrap;gap:10px;margin-top:8px;font-size:13px;color:rgba(31,41,55,.7);}",
      /* 員工端全螢幕檢視 */
      ".nwc-viewer{position:fixed;inset:0;z-index:9999;background:#f1f5f9;display:flex;flex-direction:column;}",
      ".nwc-viewer[hidden]{display:none;}",
      ".nwc-view-hd{display:flex;align-items:center;gap:10px;padding:12px 14px;background:#fff;border-bottom:1px solid rgba(17,24,39,.08);flex:0 0 auto;}",
      ".nwc-view-title{flex:1;min-width:0;font-weight:900;color:#111827;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}",
      ".nwc-view-bd{flex:1;min-height:0;overflow:auto;padding:14px;}",
      ".nwc-view-ft{padding:12px 14px;background:#fff;border-top:1px solid rgba(17,24,39,.08);display:flex;flex-direction:column;gap:10px;flex:0 0 auto;}",
      ".nwc-video{width:100%;max-height:56vh;border-radius:12px;background:#000;}",
      ".nwc-frame{width:100%;height:56vh;border:1px solid rgba(17,24,39,.12);border-radius:12px;background:#fff;}",
      ".nwc-yt-wrap{width:100%;height:56vh;border-radius:12px;overflow:hidden;background:#000;}",
      ".nwc-yt-wrap iframe{display:block;width:100% !important;height:100% !important;border:0;}",
      ".nwc-doctext{white-space:pre-wrap;line-height:1.9;background:#fff;border:1px solid rgba(17,24,39,.08);border-radius:12px;padding:16px;color:#111827;}",
      ".nwc-prog{height:8px;border-radius:999px;background:#e5e7eb;overflow:hidden;}",
      ".nwc-prog > i{display:block;height:100%;background:#d32f2f;width:0;transition:width .3s;}",
      ".nwc-sign-box{border:1px dashed rgba(17,24,39,.25);border-radius:12px;background:#fff;overflow:hidden;}",
      ".nwc-sign-box canvas{display:block;width:100%;height:180px;touch-action:none;}",
      ".nwc-flex{display:flex;gap:10px;flex-wrap:wrap;align-items:center;}",
      ".nwc-flex .grow{flex:1;min-width:0;}",
    ].join("");
    document.head.appendChild(st);
  }

  /* ================================================================== */
  /* 管理端：80% 滿版彈窗                                                */
  /* ================================================================== */
  let M = null; /* 管理端狀態 */

  function ensureManagerModal() {
    let modal = document.getElementById("nwCourseModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "nwc-modal";
    modal.id = "nwCourseModal";
    modal.hidden = true;
    modal.innerHTML =
      '<div class="nwc-backdrop" data-nwc-close="1"></div>' +
      '<div class="nwc-dialog" role="dialog" aria-modal="true" aria-label="課程管理">' +
      '  <div class="nwc-hd">' +
      '    <div class="nwc-hd-title">課程管理</div>' +
      '    <div class="nwc-tabs" id="nwcTabs"></div>' +
      '    <button class="nwc-x" type="button" data-nwc-close="1" aria-label="關閉">×</button>' +
      '  </div>' +
      '  <div class="nwc-body" id="nwcBody"></div>' +
      '</div>';
    document.body.appendChild(modal);
    modal.addEventListener("click", onManagerClick);
    return modal;
  }

  function onManagerClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const closeEl = t.closest("[data-nwc-close]");
    if (closeEl) { closeManager(); return; }
    if (!M) return;
    const tabEl = t.closest("[data-nwc-tab]");
    if (tabEl) { M.tab = tabEl.getAttribute("data-nwc-tab"); M.editing = null; renderManager(); return; }
    const recTabEl = t.closest("[data-nwc-rec-tab]");
    if (recTabEl) { M.recTab = recTabEl.getAttribute("data-nwc-rec-tab") || "all"; renderManager(); return; }
    const userEl = t.closest("[data-nwc-user]");
    if (userEl) { openWorkerPass(userEl.getAttribute("data-nwc-user")); return; }
    const addEl = t.closest("[data-nwc-add]");
    if (addEl) { M.editing = { id: "", data: newCourse(M.tab) }; renderManager(); return; }
    const editEl = t.closest("[data-nwc-edit]");
    if (editEl) {
      const c = M.courses.find((x) => x.id === editEl.getAttribute("data-nwc-edit"));
      if (c) { M.editing = { id: c.id, data: Object.assign({}, c) }; renderManager(); }
      return;
    }
    const delEl = t.closest("[data-nwc-del]");
    if (delEl) {
      const id = delEl.getAttribute("data-nwc-del");
      const c = M.courses.find((x) => x.id === id);
      if (c && window.confirm("確定刪除課程「" + (c.title || "") + "」？")) deleteCourse(id);
      return;
    }
    if (t.closest("[data-nwc-cancel]")) { M.editing = null; renderManager(); return; }
    if (t.closest("[data-nwc-save]")) { saveCourse(); return; }
    if (t.closest("[data-nwc-q-add]")) { addQuestionRow(); return; }
    const qDel = t.closest("[data-nwc-q-del]");
    if (qDel) { const row = qDel.closest("[data-q]"); if (row) row.remove(); return; }
    if (t.closest("[data-nwc-tab-add]")) { addTabRow(); return; }
    const tabDel = t.closest("[data-nwc-tab-del]");
    if (tabDel) { const row = tabDel.closest("[data-tab-row]"); if (row) row.remove(); return; }
    if (t.closest("[data-nwc-tabs-save]")) { saveTabs(); return; }
  }

  function newCourse(tabKey) {
    return {
      tab: tabKey, title: "", type: "video", materialUrl: "", materialText: "",
      minSeconds: 60, passScore: 60, questions: [], order: Date.now(),
    };
  }

  function openManager(communityId, communityName) {
    const cid = String(communityId || "").trim();
    if (!cid) return;
    ensureStyle();
    const modal = ensureManagerModal();
    M = {
      cid, name: String(communityName || ""), tabs: DEFAULT_TABS.slice(),
      tab: DEFAULT_TABS[0].key, courses: [], records: [], avatars: {}, recTab: "all",
      editing: null, busy: false, loaded: false,
    };
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    renderManager();
    closeManager._key = function (e) { if (e.key === "Escape") closeManager(); };
    document.addEventListener("keydown", closeManager._key);
    refreshManager();
  }

  function closeManager() {
    const modal = document.getElementById("nwCourseModal");
    if (modal) modal.hidden = true;
    if (closeManager._key) { document.removeEventListener("keydown", closeManager._key); closeManager._key = null; }
    document.body.style.overflow = "";
    M = null;
  }

  async function refreshManager() {
    if (!M) return;
    const cid = M.cid;
    const [cfg, courses, records] = await Promise.all([loadConfig(cid), loadCourses(cid), loadRecords(cid)]);
    if (!M || M.cid !== cid) return;
    M.tabs = cfg.tabs;
    M.courses = courses;
    M.records = records;
    if (!M.tab || (M.tab !== "records" && M.tab !== "settings" && !M.tabs.some((t) => t.key === M.tab))) {
      M.tab = M.tabs.length ? M.tabs[0].key : "records";
    }
    if (M.recTab && M.recTab !== "all" && !M.records.some((r) => String(r.courseId || "") === M.recTab)) {
      M.recTab = "all";
    }
    renderManager();
  }

  function renderManager() {
    if (!M) return;
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return;
    const tabsEl = modal.querySelector("#nwcTabs");
    const bodyEl = modal.querySelector("#nwcBody");
    let tabsHtml = M.tabs.map((t) =>
      '<button class="nwc-tab" type="button" data-nwc-tab="' + esc(t.key) + '" role="tab"' +
      (M.tab === t.key ? ' aria-selected="true"' : ' aria-selected="false"') + '>' + esc(t.label) + '</button>'
    ).join("");
    tabsHtml += '<button class="nwc-tab" type="button" data-nwc-tab="records" role="tab"' +
      (M.tab === "records" ? ' aria-selected="true"' : ' aria-selected="false"') + '>學習紀錄</button>';
    tabsHtml += '<button class="nwc-tab" type="button" data-nwc-tab="settings" role="tab"' +
      (M.tab === "settings" ? ' aria-selected="true"' : ' aria-selected="false"') + '>分頁設定</button>';
    tabsEl.innerHTML = tabsHtml;

    if (M.tab === "records") { bodyEl.innerHTML = recordsView(); hydrateRecordAvatars(); }
    else if (M.tab === "settings") bodyEl.innerHTML = settingsView();
    else if (M.editing) { bodyEl.innerHTML = editorView(M.editing.data); initEditor(); }
    else bodyEl.innerHTML = categoryView(M.tab);
  }

  function categoryView(tabKey) {
    const list = M.courses.filter((c) => String(c.tab || "") === tabKey);
    const cards = list.map((c) => {
      const q = Array.isArray(c.questions) ? c.questions.filter((x) => x && x.q).length : 0;
      return '<div class="nwc-card">' +
        '<div class="nwc-row">' +
        '  <div><span class="nwc-title">' + esc(c.title || "未命名課程") + '</span>' + typeBadge(c) + '</div>' +
        '  <div class="nwc-flex">' +
        '    <button class="nwc-btn sm" type="button" data-nwc-edit="' + esc(c.id) + '">編輯</button>' +
        '    <button class="nwc-btn sm" type="button" data-nwc-del="' + esc(c.id) + '">刪除</button>' +
        '  </div>' +
        '</div>' +
        '<div class="nwc-muted" style="margin-top:6px;">最少 ' + (Number(c.minSeconds) || 0) + ' 秒　·　測驗 ' + q + ' 題　·　及格 ' + (Number(c.passScore) || 0) + ' 分</div>' +
        '</div>';
    }).join("");
    return '<div class="nwc-row" style="margin-bottom:12px;">' +
      '<div class="nwc-muted">共 ' + list.length + ' 門課程</div>' +
      '<button class="nwc-btn primary" type="button" data-nwc-add="1">＋ 新增課程</button>' +
      '</div>' +
      (cards || '<div class="nwc-card nwc-muted">此分頁尚無課程，點右上「新增課程」開始建立。</div>');
  }

  function editorView(c) {
    const type = c.type === "doc" ? "doc" : "video";
    const rows = (Array.isArray(c.questions) ? c.questions : []).map((q, i) => questionRowHtml(q, i)).join("");
    return '<div class="nwc-ed">' +
      '<div class="nwc-field"><label>課程標題</label><input id="nwcCTitle" type="text" placeholder="例如：清潔作業標準流程" value="' + esc(c.title || "") + '"></div>' +
      '<div class="nwc-field"><label>教材類型</label><select id="nwcCType">' +
      '<option value="video"' + (type === "video" ? " selected" : "") + '>線上影片</option>' +
      '<option value="doc"' + (type === "doc" ? " selected" : "") + '>文件</option>' +
      '</select></div>' +
      '<div class="nwc-field"><label id="nwcUrlLabel">' + (type === "doc" ? "文件連結（選填）" : "影片連結") + '</label>' +
      '<input id="nwcCUrl" type="text" placeholder="' + (type === "doc" ? "PDF 或文件網址" : "YouTube 連結或影片網址") + '" value="' + esc(c.materialUrl || "") + '"></div>' +
      '<div class="nwc-field" id="nwcTextRow"' + (type === "doc" ? "" : " hidden") + '><label>文件內容（選填，將以文字顯示）</label>' +
      '<textarea id="nwcCText" rows="6" placeholder="可直接貼上課程文件內容">' + esc(c.materialText || "") + '</textarea></div>' +
      '<div class="nwc-flex">' +
      '  <div class="nwc-field grow"><label>最少觀看／閱讀秒數</label><input id="nwcCMin" type="number" min="0" step="10" value="' + (Number(c.minSeconds) || 0) + '"></div>' +
      '  <div class="nwc-field grow"><label>測驗及格分數 (%)</label><input id="nwcCPass" type="number" min="0" max="100" step="5" value="' + (Number(c.passScore) || 0) + '"></div>' +
      '</div>' +
      '<div class="nwc-sec"><span>測驗題目</span><button class="nwc-btn sm" type="button" data-nwc-q-add="1">＋ 新增題目</button></div>' +
      '<div id="nwcQuestions">' + (rows || '<div class="nwc-muted">尚未新增題目（無題目時，學員看完教材即可簽名完成）。</div>') + '</div>' +
      '<div class="nwc-flex" style="justify-content:flex-end;margin-top:6px;">' +
      '  <button class="nwc-btn" type="button" data-nwc-cancel="1">取消</button>' +
      '  <button class="nwc-btn primary" type="button" data-nwc-save="1">儲存課程</button>' +
      '</div>' +
      '</div>';
  }

  let qSeq = 0;
  function questionRowHtml(q, idx) {
    qSeq += 1;
    const name = "nwcAns" + qSeq;
    const opts = (Array.isArray(q && q.options) ? q.options : []).concat(["", "", "", ""]).slice(0, 4);
    const answer = q && typeof q.answer === "number" ? q.answer : -1;
    const optHtml = opts.map((o, k) =>
      '<div class="nwc-opt"><input type="radio" name="' + name + '" value="' + k + '"' + (answer === k ? " checked" : "") + '>' +
      '<input class="nwc-opt-text" type="text" placeholder="選項 ' + (k + 1) + '" value="' + esc(o || "") + '"></div>'
    ).join("");
    return '<div class="nwc-q" data-q>' +
      '<div class="nwc-q-hd"><span>題目 ' + (idx + 1) + '</span>' +
      '<button class="nwc-btn sm" type="button" data-nwc-q-del="1">刪除</button></div>' +
      '<input class="nwc-q-text" type="text" placeholder="題目內容" value="' + esc((q && q.q) || "") + '">' +
      '<div class="nwc-muted">勾選正確答案：</div>' + optHtml +
      '</div>';
  }

  function initEditor() {
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return;
    const typeSel = modal.querySelector("#nwcCType");
    if (typeSel) {
      typeSel.addEventListener("change", () => {
        const isDoc = typeSel.value === "doc";
        const url = modal.querySelector("#nwcCUrl");
        const label = modal.querySelector("#nwcUrlLabel");
        const row = modal.querySelector("#nwcTextRow");
        if (url) url.setAttribute("placeholder", isDoc ? "PDF 或文件網址" : "YouTube 連結或影片網址");
        if (label) label.textContent = isDoc ? "文件連結（選填）" : "影片連結";
        if (row) row.hidden = !isDoc;
      });
    }
  }

  function addQuestionRow() {
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return;
    const host = modal.querySelector("#nwcQuestions");
    if (!host) return;
    const emptyHint = host.querySelector(".nwc-muted");
    if (emptyHint && !host.querySelector("[data-q]")) emptyHint.remove();
    const idx = host.querySelectorAll("[data-q]").length;
    const wrap = document.createElement("div");
    wrap.innerHTML = questionRowHtml({ q: "", options: [], answer: -1 }, idx);
    host.appendChild(wrap.firstChild);
  }

  function readQuestions() {
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return [];
    const rows = Array.from(modal.querySelectorAll("#nwcQuestions [data-q]"));
    return rows.map((row) => {
      const q = String((row.querySelector(".nwc-q-text") || {}).value || "").trim();
      const opts = Array.from(row.querySelectorAll(".nwc-opt-text")).map((x) => String(x.value || "").trim());
      const ansEl = row.querySelector("input[type=radio]:checked");
      const answer = ansEl ? Number(ansEl.value) : -1;
      return { q, options: opts, answer };
    }).filter((x) => x.q);
  }

  async function saveCourse() {
    if (!M || !M.editing) return;
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return;
    const val = (sel, fallback) => {
      const el = modal.querySelector(sel);
      return el ? String(el.value || "").trim() : (fallback || "");
    };
    const title = val("#nwcCTitle");
    if (!title) { window.alert("請輸入課程標題。"); return; }
    const payload = {
      tab: M.editing.data.tab || M.tab,
      title,
      type: val("#nwcCType") === "doc" ? "doc" : "video",
      materialUrl: val("#nwcCUrl"),
      materialText: val("#nwcCText"),
      minSeconds: Math.max(0, parseInt(val("#nwcCMin", "0"), 10) || 0),
      passScore: Math.max(0, Math.min(100, parseInt(val("#nwcCPass", "0"), 10) || 0)),
      questions: readQuestions(),
      order: Number(M.editing.data.order) || Date.now(),
      updatedAt: serverTs(),
    };
    const cid = M.cid;
    try {
      if (M.editing.id) await coursesCol(cid).doc(M.editing.id).set(payload, { merge: true });
      else await coursesCol(cid).add(Object.assign({ createdAt: serverTs() }, payload));
      M.editing = null;
      await refreshManager();
    } catch (e) {
      console.error("save course failed", e);
      window.alert("儲存失敗，請稍後再試。");
    }
  }

  async function deleteCourse(id) {
    if (!M) return;
    const cid = M.cid;
    try {
      await coursesCol(cid).doc(id).delete();
      await refreshManager();
    } catch (e) {
      console.error("delete course failed", e);
      window.alert("刪除失敗，請稍後再試。");
    }
  }

  function avInit(name) {
    const s = String(name || "").trim();
    return s ? s.slice(0, 1).toUpperCase() : "?";
  }

  function openWorkerPass(uid) {
    if (!M) return;
    const cid = String(M.cid || "").trim();
    if (!cid) return;
    const u = String(uid || "").trim();
    location.href = "worker-pass.html?c=" + encodeURIComponent(cid) + (u ? "&u=" + encodeURIComponent(u) : "");
  }

  /* 學習紀錄：依「課程」分頁顯示，切換分頁只顯示該課程的紀錄 */
  function recordsView() {
    const titleById = {};
    M.courses.forEach((c) => { titleById[c.id] = c.title; });

    const courseIds = [];
    M.records.forEach((r) => {
      const id = String(r.courseId || "");
      if (id && courseIds.indexOf(id) < 0) courseIds.push(id);
    });
    const activeTab = (M.recTab && (M.recTab === "all" || courseIds.indexOf(M.recTab) >= 0)) ? M.recTab : "all";
    const tabs = [{ key: "all", label: "全部" }].concat(courseIds.map((id) => ({
      key: id, label: String(titleById[id] || id),
    })));
    const tabsHtml = tabs.map((t) =>
      '<button class="nwc-rec-chip" type="button" data-nwc-rec-tab="' + esc(t.key) + '"' +
      (activeTab === t.key ? ' aria-selected="true"' : ' aria-selected="false"') + '>' + esc(t.label) + '</button>'
    ).join("");

    const list = M.records.filter((r) => activeTab === "all" || String(r.courseId || "") === activeTab);
    const rows = list.map((r) => {
      const uid = String(r.uid || "");
      const name = r.userName || uid || "—";
      return '<tr>' +
        '<td class="nwc-av-cell"><button class="nwc-av" type="button" data-nwc-user="' + esc(uid) + '" title="查看學習護照">' +
        esc(avInit(name)) + '</button></td>' +
        '<td>' + esc(name) + '</td>' +
        '<td>' + esc(r.courseTitle || titleById[r.courseId] || r.courseId || "—") + '</td>' +
        '<td>' + fmtDur(r.watchedSeconds) + '</td>' +
        '<td>' + (r.quizScore == null ? "—" : Number(r.quizScore) + " 分") + '</td>' +
        '<td>' + (r.completed ? "已完成" : "未完成") + '</td>' +
        '<td>' + (r.signatureDataUrl ? "已簽名" : "—") + '</td>' +
        '<td>' + fmtDate(r.lastViewedAt || r.updatedAt) + '</td>' +
        '</tr>';
    }).join("");
    return '<div class="nwc-card">' +
      '<div class="nwc-row" style="margin-bottom:10px;"><div class="nwc-title">學習紀錄</div>' +
      '<div class="nwc-muted">共 ' + list.length + ' 筆</div></div>' +
      '<div class="nwc-rec-tabs">' + tabsHtml + '</div>' +
      '<div style="overflow:auto;">' +
      '<table class="nwc-tbl"><thead><tr>' +
      '<th>大頭照</th><th>人員</th><th>課程</th><th>觀看時數</th><th>測驗分數</th><th>狀態</th><th>簽名</th><th>最後更新</th>' +
      '</tr></thead><tbody>' +
      (rows || '<tr><td colspan="8" class="nwc-muted">尚無學習紀錄。</td></tr>') +
      '</tbody></table></div></div>';
  }

  /* 學習紀錄表「大頭照」：向 users/{uid} 取得頭像後填入快取 */
  async function hydrateRecordAvatars() {
    if (!M) return;
    const cid = M.cid;
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return;
    const uids = [];
    modal.querySelectorAll("[data-nwc-user]").forEach((cell) => {
      const uid = String(cell.getAttribute("data-nwc-user") || "").trim();
      if (uid && uids.indexOf(uid) < 0) uids.push(uid);
    });
    for (const uid of uids) {
      if (!M || M.cid !== cid) return;
      if (!(uid in M.avatars)) {
        M.avatars[uid] = "";
        try {
          const snap = await db.collection("users").doc(uid).get();
          const d = snap && snap.exists ? (snap.data() || {}) : {};
          M.avatars[uid] = String(d.avatarDataUrl || d.avatar || "").trim();
        } catch (e) { M.avatars[uid] = ""; }
      }
      const url = M.avatars[uid];
      if (!url) continue;
      modal.querySelectorAll("[data-nwc-user]").forEach((cell) => {
        if (String(cell.getAttribute("data-nwc-user") || "") !== uid || cell.querySelector("img")) return;
        const img = document.createElement("img");
        img.alt = "";
        img.src = url;
        cell.innerHTML = "";
        cell.appendChild(img);
      });
    }
  }

  function settingsView() {
    const rows = M.tabs.map((t, i) =>
      '<div class="nwc-opt" data-tab-row style="margin-bottom:8px;">' +
      '<input class="nwc-tab-key" type="text" placeholder="代碼（英數）" value="' + esc(t.key) + '" style="width:140px;">' +
      '<input class="nwc-tab-label" type="text" placeholder="分頁名稱" value="' + esc(t.label) + '">' +
      '<button class="nwc-btn sm" type="button" data-nwc-tab-del="1">刪除</button>' +
      '</div>'
    ).join("");
    return '<div class="nwc-card">' +
      '<div class="nwc-title" style="margin-bottom:6px;">分頁設定</div>' +
      '<div class="nwc-muted" style="margin-bottom:12px;">調整課程分頁名稱（例如新增「消防訓練」）。代碼為英數，儲存後作為課程分類鍵。</div>' +
      '<div id="nwcTabsEdit">' + rows + '</div>' +
      '<div class="nwc-flex" style="margin-top:10px;">' +
      '<button class="nwc-btn sm" type="button" data-nwc-tab-add="1">＋ 新增分頁</button>' +
      '<button class="nwc-btn primary sm" type="button" data-nwc-tabs-save="1">儲存分頁</button>' +
      '</div></div>';
  }

  function addTabRow() {
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return;
    const host = modal.querySelector("#nwcTabsEdit");
    if (!host) return;
    const div = document.createElement("div");
    div.className = "nwc-opt";
    div.setAttribute("data-tab-row", "");
    div.style.marginBottom = "8px";
    div.innerHTML =
      '<input class="nwc-tab-key" type="text" placeholder="代碼（英數）" style="width:140px;">' +
      '<input class="nwc-tab-label" type="text" placeholder="分頁名稱">' +
      '<button class="nwc-btn sm" type="button" data-nwc-tab-del="1">刪除</button>';
    host.appendChild(div);
  }

  async function saveTabs() {
    if (!M) return;
    const modal = document.getElementById("nwCourseModal");
    if (!modal) return;
    const rows = Array.from(modal.querySelectorAll("#nwcTabsEdit [data-tab-row]"));
    const tabs = [];
    for (const row of rows) {
      const key = String((row.querySelector(".nwc-tab-key") || {}).value || "").trim().replace(/[^A-Za-z0-9_-]/g, "");
      const label = String((row.querySelector(".nwc-tab-label") || {}).value || "").trim();
      if (key && label && !tabs.some((t) => t.key === key)) tabs.push({ key, label });
    }
    if (!tabs.length) { window.alert("請至少保留一個分頁。"); return; }
    const cid = M.cid;
    try {
      await configRef(cid).set({ tabs, updatedAt: serverTs() }, { merge: true });
      await refreshManager();
    } catch (e) {
      console.error("save course tabs failed", e);
      window.alert("儲存失敗，請稍後再試。");
    }
  }

  /* ================================================================== */
  /* 員工端：課程頁籤                                                    */
  /* ================================================================== */
  function renderWorkerTab(ctx, el) {
    ensureStyle();
    const state = {
      ctx, el, tabs: DEFAULT_TABS.slice(), courses: [], records: {},
      activeTab: "", viewer: null, timer: null, unload: null,
    };

    function recordOf(courseId) { return state.records[courseId] || null; }

    async function load() {
      const cid = ctx.communityId || ctx.cid;
      el.innerHTML = '<section class="wc-card"><div class="wc-empty">載入中…</div></section>';
      const [cfg, courses, records] = await Promise.all([loadConfig(cid), loadCourses(cid), loadRecords(cid)]);
      state.tabs = cfg.tabs;
      state.courses = courses;
      state.records = {};
      records.forEach((r) => {
        if (String(r.uid || "") === String(ctx.uid || "")) state.records[r.courseId] = r;
      });
      if (!state.activeTab || !state.tabs.some((t) => t.key === state.activeTab)) {
        state.activeTab = state.tabs.length ? state.tabs[0].key : "";
      }
      render();
    }

    function statusOf(course) {
      const r = recordOf(course.id);
      if (r && r.signatureDataUrl) return { label: "已完成簽名", cls: "ok" };
      if (r && r.completed) return { label: "待簽名", cls: "warn" };
      if (r) return { label: "學習中", cls: "" };
      return { label: "未開始", cls: "" };
    }

    function render() {
      const chips = state.tabs.map((t) =>
        '<button class="nwc-wchip" type="button" data-nwc-wtab="' + esc(t.key) + '"' +
        (state.activeTab === t.key ? ' aria-selected="true"' : '') + '>' + esc(t.label) + '</button>'
      ).join("");
      const list = state.courses.filter((c) => String(c.tab || "") === state.activeTab);
      const cards = list.map((c) => {
        const r = recordOf(c.id);
        const st = statusOf(c);
        const q = Array.isArray(c.questions) ? c.questions.filter((x) => x && x.q).length : 0;
        return '<div class="nwc-wcard" data-nwc-wopen="' + esc(c.id) + '">' +
          '<div class="t">' + esc(c.title || "未命名課程") + typeBadge(c) +
          '<span class="nwc-badge ' + st.cls + '">' + st.label + '</span></div>' +
          '<div class="s">' +
          '<span>觀看 ' + fmtDur(r && r.watchedSeconds) + '</span>' +
          '<span>測驗 ' + (r && r.quizScore != null ? Number(r.quizScore) + " 分" : "—") + (q ? "" : "（無）") + '</span>' +
          '<span>最少 ' + (Number(c.minSeconds) || 0) + ' 秒</span>' +
          '</div></div>';
      }).join("");
      el.innerHTML =
        '<section class="wc-card"><div class="nwc-worker">' +
        '<div class="nwc-row" style="margin-bottom:2px;">' +
        '<span class="nwc-title" style="font-size:15px;">課程</span>' +
        '<button class="nwc-btn sm" type="button" data-nwc-pass="1">學習護照</button>' +
        '</div>' +
        '<div class="nwc-wtabs">' + (chips || '<span class="nwc-muted">尚無課程分頁</span>') + '</div>' +
        (cards || '<div class="wc-empty">此分頁尚無課程。</div>') +
        '</div></section>';
      const passBtn = el.querySelector("[data-nwc-pass]");
      if (passBtn) passBtn.onclick = () => {
        const cid = ctx.communityId || ctx.cid;
        location.href = "worker-pass.html" + (cid ? "?c=" + encodeURIComponent(cid) : "");
      };
      el.querySelectorAll("[data-nwc-wtab]").forEach((b) => {
        b.onclick = () => { state.activeTab = b.getAttribute("data-nwc-wtab"); render(); };
      });
      el.querySelectorAll("[data-nwc-wopen]").forEach((b) => {
        b.onclick = () => {
          const c = state.courses.find((x) => x.id === b.getAttribute("data-nwc-wopen"));
          if (c) openViewer(c);
        };
      });
    }

    function openViewer(course) {
      const cid = state.ctx.communityId || state.ctx.cid;
      const need = Math.max(0, Number(course.minSeconds) || 0);
      const existing = recordOf(course.id) || {};
      state.viewer = {
        course, need, mode: "material",
        watched: Math.max(0, Number(existing.watchedSeconds) || 0),
        lastSaved: Math.max(0, Number(existing.watchedSeconds) || 0),
        quizPassed: !!existing.quizPassed,
        signed: !!(existing && existing.signatureDataUrl),
        duration: 0, endedFull: false, player: null, _mediaCleanup: null,
      };
      const v = document.createElement("div");
      v.className = "nwc-viewer";
      v.id = "nwcViewer";
      v.innerHTML =
        '<div class="nwc-view-hd">' +
        '<div class="nwc-view-title">' + esc(course.title || "課程") + '</div>' +
        '<button class="nwc-x" type="button" data-nwc-vclose="1" aria-label="關閉">×</button>' +
        '</div>' +
        '<div class="nwc-view-bd" id="nwcViewBd"></div>' +
        '<div class="nwc-view-ft" id="nwcViewFt"></div>';
      document.body.appendChild(v);
      document.body.style.overflow = "hidden";
      v.querySelectorAll("[data-nwc-vclose]").forEach((b) => { b.onclick = closeViewer; });
      state.unload = () => persistRecord();
      window.addEventListener("pagehide", state.unload);
      state.timer = window.setInterval(tick, 1000);
      renderViewer();
    }

    /* 更新進度條／已觀看文字／測驗按鈕可用狀態 */
    function refreshProgressUi() {
      const bd = document.getElementById("nwcViewBd");
      if (!bd || !state.viewer) return;
      const need = state.viewer.need;
      const prog = bd.querySelector(".nwc-prog > i");
      const txt = bd.querySelector("[data-nwc-wtime]");
      if (prog) prog.style.width = (need > 0 ? Math.min(100, Math.round((state.viewer.watched / need) * 100)) : 100) + "%";
      if (txt) txt.textContent = "已觀看 " + fmtDur(state.viewer.watched) + (need > 0 ? "／需 " + fmtDur(need) : "");
      if (state.viewer.mode === "material") {
        const btn = document.getElementById("nwcQuizBtn");
        if (btn && state.viewer.watched >= need && btn.disabled) {
          btn.disabled = false;
          const hint = document.getElementById("nwcQuizHint");
          if (hint) hint.textContent = "";
        }
      }
    }

    /* 直接設定觀看秒數：只增不減（用於影片播畢時一次計入完整時長） */
    function setWatched(sec) {
      if (!state.viewer) return;
      const n = Math.max(0, Math.floor(Number(sec) || 0));
      if (n > (state.viewer.watched || 0)) {
        state.viewer.watched = n;
        refreshProgressUi();
      }
    }

    /* 解除目前教材的媒體監聽／播放器 */
    function teardownMedia() {
      const v = state.viewer;
      if (!v) return;
      if (v._mediaCleanup) { try { v._mediaCleanup(); } catch (e) {} v._mediaCleanup = null; }
      if (v.player && typeof v.player.destroy === "function") { try { v.player.destroy(); } catch (e) {} }
      v.player = null;
      v.duration = 0;
    }

    /* 綁定教材媒體：僅用於偵測影片播畢（播畢即計入完整時長），觀看時數本身由 tick() 即時累積 */
    function bindMediaProgress() {
      teardownMedia();
      const bd = document.getElementById("nwcViewBd");
      const v = state.viewer;
      if (!bd || !v) return;
      /* 直連影音檔：播放結束時計入完整時長 */
      const video = bd.querySelector("video.nwc-video");
      if (video) {
        v.player = video;
        const onMeta = function () { if (isFinite(video.duration)) v.duration = video.duration; };
        const onEnded = function () { if (isFinite(video.duration)) setWatched(video.duration); };
        video.addEventListener("loadedmetadata", onMeta);
        video.addEventListener("ended", onEnded);
        v._mediaCleanup = function () {
          video.removeEventListener("loadedmetadata", onMeta);
          video.removeEventListener("ended", onEnded);
        };
        return;
      }
      /* YouTube：播放結束（state 0）時計入完整時長 */
      const ytHost = bd.querySelector("[data-nwc-ytid]");
      if (ytHost) {
        const id = ytHost.getAttribute("data-nwc-ytid") || "";
        ensureYtApi(function () {
          if (state.viewer !== v || !(window.YT && window.YT.Player)) return;
          try {
            const player = new window.YT.Player(ytHost, {
              videoId: id,
              playerVars: { rel: 0, playsinline: 1, origin: (location.origin && location.origin !== "null") ? location.origin : undefined },
              events: {
                onReady: function () {
                  if (state.viewer !== v) return;
                  v.player = player;
                  try { v.duration = (player.getDuration && player.getDuration()) || 0; } catch (e) {}
                },
                onStateChange: function (e) {
                  if (state.viewer !== v) return;
                  if (e && e.data === 0) {
                    let dur = 0;
                    try { dur = (player.getDuration && player.getDuration()) || 0; } catch (err) {}
                    if (!dur && v.duration) dur = v.duration;
                    if (dur) setWatched(dur);
                  }
                },
              },
            });
          } catch (e) { /* 載入失敗則仍以即時累積計時 */ }
        });
        return;
      }
      /* Vimeo：播放結束時計入完整時長 */
      const vim = bd.querySelector("[data-nwc-vimeo]");
      if (vim) {
        ensureVimeoApi(function () {
          if (state.viewer !== v || !(window.Vimeo && window.Vimeo.Player)) return;
          try {
            const player = new window.Vimeo.Player(vim);
            v.player = player;
            player.on("ended", function () {
              if (state.viewer !== v) return;
              player.getDuration().then(function (dur) { setWatched(dur); }).catch(function () {});
            });
          } catch (e) { /* 載入失敗則仍以即時累積計時 */ }
        });
        return;
      }
    }

    /* 即時累積：檢視器開啟且頁面可見時，每秒累加 1 秒觀看時數 */
    function tick() {
      if (!state.viewer) return;
      if (document.visibilityState !== "visible") return;
      state.viewer.watched += 1;
      refreshProgressUi();
      if (state.viewer.watched - state.viewer.lastSaved >= 15) {
        state.viewer.lastSaved = state.viewer.watched;
        persistRecord();
      }
    }

    function persistRecord() {
      if (!state.viewer) return;
      const cid = state.ctx.communityId || state.ctx.cid;
      const course = state.viewer.course;
      const patch = { watchedSeconds: state.viewer.watched, lastViewedAt: serverTs(), updatedAt: serverTs() };
      const rec = recordOf(course.id);
      if (!rec || !rec.createdAt) patch.createdAt = serverTs();
      return recordsCol(cid).doc(recId(state.ctx.uid, course.id)).set(Object.assign({
        uid: state.ctx.uid, userName: state.ctx.userName || "", category: state.ctx.category || "",
        courseId: course.id, courseTitle: course.title || "", tab: course.tab || "",
      }, patch), { merge: true }).catch((e) => { console.warn("save course record failed", e); });
    }

    function closeViewer() {
      const v = document.getElementById("nwcViewer");
      if (state.timer) { window.clearInterval(state.timer); state.timer = null; }
      if (state.unload) { window.removeEventListener("pagehide", state.unload); state.unload = null; }
      teardownMedia();
      persistRecord().then(() => { state.viewer = null; load(); });
      if (v) v.remove();
      document.body.style.overflow = "";
    }

    function renderViewer() {
      const bd = document.getElementById("nwcViewBd");
      const ft = document.getElementById("nwcViewFt");
      if (!bd || !ft || !state.viewer) return;
      const course = state.viewer.course;
      const mode = state.viewer.mode;
      if (mode !== "material") teardownMedia();
      if (mode === "material") {
        bd.innerHTML =
          '<div class="nwc-prog" style="margin-bottom:12px;"><i style="width:' +
          (state.viewer.need > 0 ? Math.min(100, Math.round((state.viewer.watched / state.viewer.need) * 100)) : 100) +
          '%"></i></div>' +
          materialHtml(course);
        bindMediaProgress();
        const canQuiz = state.viewer.watched >= state.viewer.need;
        ft.innerHTML =
          '<div class="nwc-flex"><span class="nwc-muted" data-nwc-wtime>已觀看 ' + fmtDur(state.viewer.watched) +
          (state.viewer.need > 0 ? "／需 " + fmtDur(state.viewer.need) : "") + '</span>' +
          '<span class="grow"></span><span class="nwc-muted" id="nwcQuizHint">' +
          (canQuiz ? "" : "需看完教材才能測驗") + '</span></div>' +
          '<div class="nwc-flex" style="justify-content:flex-end;">' +
          '<button class="nwc-btn primary" type="button" id="nwcQuizBtn"' + (canQuiz ? "" : " disabled") + '>進行測驗</button>' +
          '</div>';
        const qb = document.getElementById("nwcQuizBtn");
        if (qb) qb.onclick = () => { state.viewer.mode = "quiz"; renderViewer(); };
      } else if (mode === "quiz") {
        const qs = (Array.isArray(course.questions) ? course.questions : []).filter((x) => x && x.q);
        if (!qs.length) {
          state.viewer.mode = "material";
          renderViewer();
          return;
        }
        bd.innerHTML = qs.map((q, i) =>
          '<div class="nwc-q"><div class="nwc-q-hd"><span>第 ' + (i + 1) + ' 題</span></div>' +
          '<div style="font-weight:800;color:#111827;margin:4px 0 8px;">' + esc(q.q) + '</div>' +
          (Array.isArray(q.options) ? q.options : []).map((o, k) =>
            (String(o || "").trim() ? '<label class="nwc-opt"><input type="radio" name="nwcQuiz' + i + '" value="' + k + '"><span>' + esc(o) + '</span></label>' : "")
          ).join("") +
          '</div>'
        ).join("");
        ft.innerHTML =
          '<div class="nwc-flex" style="justify-content:space-between;">' +
          '<span class="nwc-muted">及格分數 ' + (Number(course.passScore) || 0) + ' 分</span>' +
          '<div class="nwc-flex">' +
          '<button class="nwc-btn" type="button" id="nwcQuizBack">回教材</button>' +
          '<button class="nwc-btn primary" type="button" id="nwcQuizSubmit">送出測驗</button>' +
          '</div></div>';
        document.getElementById("nwcQuizBack").onclick = () => { state.viewer.mode = "material"; renderViewer(); };
        document.getElementById("nwcQuizSubmit").onclick = submitQuiz;
      } else if (mode === "done") {
        const r = recordOf(course.id) || {};
        const qs = (Array.isArray(course.questions) ? course.questions : []).filter((x) => x && x.q);
        const hasQuiz = qs.length > 0;
        const passed = !!r.quizPassed;
        const blocked = hasQuiz && !passed;
        bd.innerHTML =
          '<div class="nwc-card" style="text-align:center;">' +
          '<div style="font-size:42px;">' + (blocked ? "📝" : "✅") + '</div>' +
          '<div class="nwc-title" style="margin-top:8px;">' + (blocked ? "尚未通過測驗" : (hasQuiz ? "測驗通過" : "已完成課程")) + '</div>' +
          '<div class="nwc-muted" style="margin-top:6px;">' + (r.quizScore != null ? "本次分數 " + Number(r.quizScore) + " 分　·　" : "") +
          "觀看時數 " + fmtDur(state.viewer.watched) + '</div>' +
          '</div>';
        const alreadySigned = !!r.signatureDataUrl;
        ft.innerHTML =
          '<div class="nwc-flex" style="justify-content:space-between;">' +
          '<button class="nwc-btn" type="button" id="nwcReview">回教材</button>' +
          (blocked
            ? '<button class="nwc-btn primary" type="button" id="nwcRetry">重新測驗</button>'
            : '<button class="nwc-btn primary" type="button" id="nwcSignBtn"' + (alreadySigned ? " disabled" : "") + '>' +
              (alreadySigned ? "已確認簽名" : "確認簽名") + '</button>') +
          '</div>';
        document.getElementById("nwcReview").onclick = () => { state.viewer.mode = "material"; renderViewer(); };
        const retry = document.getElementById("nwcRetry");
        if (retry) retry.onclick = () => { state.viewer.mode = "quiz"; renderViewer(); };
        const sb = document.getElementById("nwcSignBtn");
        if (sb) sb.onclick = () => { state.viewer.mode = "sign"; renderViewer(); };
      } else if (mode === "sign") {
        bd.innerHTML =
          '<div class="nwc-card">' +
          '<div class="nwc-title">確認簽名</div>' +
          '<div class="nwc-muted" style="margin:6px 0 10px;">請於下方簽名，確認已完成「' + esc(course.title || "本課程") + '」之訓練與測驗。</div>' +
          '<div class="nwc-sign-box"><canvas id="nwcSignCanvas" width="640" height="360"></canvas></div>' +
          '<div class="nwc-flex" style="justify-content:flex-end;margin-top:8px;">' +
          '<button class="nwc-btn sm" type="button" id="nwcSignClear">清除</button>' +
          '</div></div>';
        ft.innerHTML =
          '<div class="nwc-flex" style="justify-content:space-between;">' +
          '<button class="nwc-btn" type="button" id="nwcSignBack">回上頁</button>' +
          '<button class="nwc-btn primary" type="button" id="nwcSignSave">送出簽名</button>' +
          '</div>';
        initSignPad();
        document.getElementById("nwcSignBack").onclick = () => { state.viewer.mode = "done"; renderViewer(); };
        document.getElementById("nwcSignSave").onclick = saveSignature;
      }
    }

    async function submitQuiz() {
      const course = state.viewer.course;
      const qs = (Array.isArray(course.questions) ? course.questions : []).filter((x) => x && x.q);
      let correct = 0;
      qs.forEach((q, i) => {
        const el = document.querySelector('input[name="nwcQuiz' + i + '"]:checked');
        if (el && Number(el.value) === Number(q.answer)) correct += 1;
      });
      const score = Math.round((correct / qs.length) * 100);
      const pass = score >= (Number(course.passScore) || 0);
      state.viewer.quizPassed = pass;
      const rec = recordOf(course.id) || {};
      const patch = {
        quizScore: score, quizPassed: pass,
        completed: true, quizAt: serverTs(), updatedAt: serverTs(),
        lastViewedAt: serverTs(), watchedSeconds: state.viewer.watched,
      };
      if (!rec || !rec.createdAt) patch.createdAt = serverTs();
      const cid = state.ctx.communityId || state.ctx.cid;
      try {
        await recordsCol(cid).doc(recId(state.ctx.uid, course.id)).set(Object.assign({
          uid: state.ctx.uid, userName: state.ctx.userName || "", category: state.ctx.category || "",
          courseId: course.id, courseTitle: course.title || "", tab: course.tab || "",
        }, patch), { merge: true });
      } catch (e) { console.warn("save quiz failed", e); }
      state.records[course.id] = Object.assign({}, rec, patch);
      state.viewer.mode = "done";
      renderViewer();
    }

    let signHasInk = false;
    function initSignPad() {
      const canvas = document.getElementById("nwcSignCanvas");
      if (!canvas) return;
      const ctx2d = canvas.getContext("2d");
      ctx2d.lineWidth = 2.4;
      ctx2d.lineCap = "round";
      ctx2d.lineJoin = "round";
      ctx2d.strokeStyle = "#111827";
      signHasInk = false;
      let drawing = false;
      const posOf = (e) => {
        const rect = canvas.getBoundingClientRect();
        const cx = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
        const cy = (e.touches ? e.touches[0].clientY : e.clientY) - rect.top;
        return { x: cx * (canvas.width / rect.width), y: cy * (canvas.height / rect.height) };
      };
      const start = (e) => { drawing = true; const p = posOf(e); ctx2d.beginPath(); ctx2d.moveTo(p.x, p.y); };
      const move = (e) => { if (!drawing) return; try { e.preventDefault(); } catch (err) {} const p = posOf(e); ctx2d.lineTo(p.x, p.y); ctx2d.stroke(); signHasInk = true; };
      const end = () => { drawing = false; };
      canvas.addEventListener("mousedown", start);
      canvas.addEventListener("mousemove", move);
      window.addEventListener("mouseup", end);
      canvas.addEventListener("touchstart", start, { passive: true });
      canvas.addEventListener("touchmove", move, { passive: false });
      canvas.addEventListener("touchend", end);
      const clear = document.getElementById("nwcSignClear");
      if (clear) clear.onclick = () => { ctx2d.clearRect(0, 0, canvas.width, canvas.height); signHasInk = false; };
    }

    async function saveSignature() {
      const canvas = document.getElementById("nwcSignCanvas");
      if (!canvas || !signHasInk) { window.alert("請先於簽名區簽名。"); return; }
      let dataUrl = "";
      try { dataUrl = canvas.toDataURL("image/png"); } catch (e) { /* 忽略 */ }
      const course = state.viewer.course;
      const rec = recordOf(course.id) || {};
      const patch = {
        signatureDataUrl: dataUrl, signedAt: serverTs(), signedName: state.ctx.userName || "",
        completed: true, completedAt: serverTs(), updatedAt: serverTs(),
        watchedSeconds: state.viewer.watched, lastViewedAt: serverTs(),
      };
      if (!rec || !rec.createdAt) patch.createdAt = serverTs();
      const cid = state.ctx.communityId || state.ctx.cid;
      try {
        await recordsCol(cid).doc(recId(state.ctx.uid, course.id)).set(Object.assign({
          uid: state.ctx.uid, userName: state.ctx.userName || "", category: state.ctx.category || "",
          courseId: course.id, courseTitle: course.title || "", tab: course.tab || "",
        }, patch), { merge: true });
        state.viewer.signed = true;
        state.records[course.id] = Object.assign({}, rec, patch);
        state.viewer.mode = "done";
        renderViewer();
      } catch (e) {
        console.error("save signature failed", e);
        window.alert("簽名儲存失敗，請稍後再試。");
      }
    }

    load();
  }

  /* ------------------------------------------------------------------ */
  /* 對外                                                                */
  /* ------------------------------------------------------------------ */
  window.NwCourse = {
    openManager,
    renderWorkerTab,
    DEFAULT_TABS,
  };
})();
