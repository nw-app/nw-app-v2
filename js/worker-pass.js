/*
 * 學習護照頁（worker-pass）
 * 顯示指定人員（預設為登入者本人）的課程學習資訊：上課時數、測驗結果（彙總＋明細）。
 *
 * 入口：
 *   worker-pass.html                         → 本人紀錄
 *   worker-pass.html?c=<cid>&u=<uid>         → 管理階層／系統管理員查看指定人員紀錄
 *
 * 誰可以看：
 *   - 本人：一律可看自己的紀錄。
 *   - 管理階層（社區／總幹事／秘書）與系統管理員：可帶 ?u= 指定查看該員紀錄。
 *
 * Firestore：
 *   communities/{cid}/courseConfig/config
 *   communities/{cid}/courses/{id}
 *   communities/{cid}/courseRecords/{uid}_{courseId}
 */
(function () {
  "use strict";

  const fbConfig = window.FIREBASE_CONFIG;
  if (!fbConfig) { console.error("Missing FIREBASE_CONFIG (worker-pass)"); return; }
  try { firebase.initializeApp(fbConfig); } catch (e) { /* 已初始化 */ }
  const auth = firebase.auth();
  const db = firebase.firestore();
  try {
    db.settings({
      experimentalAutoDetectLongPolling: true,
      experimentalForceLongPolling: true,
      useFetchStreams: false,
      ignoreUndefinedProperties: true,
    });
  } catch (e) { /* 忽略 */ }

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
  function getParam(k) {
    try { return new URLSearchParams(location.search).get(k) || ""; } catch (e) { return ""; }
  }
  function activeCommunityId() {
    const p = String(getParam("c") || "").trim();
    const stored = String(localStorage.getItem("csp_active_community_v1") || "").trim();
    return p || stored || "";
  }
  function initial(name, email) {
    const s = String(name || email || "學").trim();
    return s ? s.slice(0, 1).toUpperCase() : "學";
  }

  /* ------------------------------------------------------------------ */
  /* DOM / 狀態                                                          */
  /* ------------------------------------------------------------------ */
  const el = {
    body: document.getElementById("wcBody"),
    communityName: document.getElementById("wcCommunityName"),
    userName: document.getElementById("wcUserName"),
    avatar: document.getElementById("wcAvatar"),
    avatarImg: document.getElementById("wcAvatarImg"),
    userChip: document.getElementById("btnUserChip"),
    menu: document.getElementById("wpMenu"),
    signOut: document.getElementById("wpSignOut"),
    toast: document.getElementById("wcToast"),
  };

  const state = {
    user: null,
    profile: {},
    userName: "",
    communityId: "",
    communityName: "",
    targetUid: "",
    targetName: "",
    canViewOthers: false,
    tabs: [],
    courses: [],
    records: {},
    recordList: [],
    ready: false,
  };

  function toast(msg, isErr) {
    if (!el.toast) return;
    el.toast.textContent = String(msg || "");
    el.toast.classList.add("show");
    el.toast.style.background = isErr ? "rgba(220,38,38,.95)" : "rgba(17,24,39,.94)";
    window.clearTimeout(toast._t);
    toast._t = window.setTimeout(function () { el.toast.classList.remove("show"); }, 2200);
  }

  const commDoc = (cid) => db.collection("communities").doc(String(cid));

  /* ------------------------------------------------------------------ */
  /* 身分判定                                                            */
  /* ------------------------------------------------------------------ */
  function isSysAdmin(profile, user) {
    const role = String((profile && profile.role) || "").trim();
    if (role === "系統" || role === "系統管理員" || role === "系統管理者" || role === "admin") return true;
    return !!(user && String(user.email || "") === "nwapp.eason@gmail.com");
  }
  /* 社區管理階層：社區帳號，或工作職別為總幹事／秘書 */
  function isManager(profile) {
    const role = String((profile && profile.role) || "").trim();
    const cat = String((profile && profile.category) || "").trim();
    return role === "社區" || role === "community" || role === "manager" || role === "secretary" ||
      cat === "總幹事" || cat === "秘書";
  }

  /* ------------------------------------------------------------------ */
  /* 使用者／社區載入                                                    */
  /* ------------------------------------------------------------------ */
  async function loadProfile(user) {
    let data = {};
    try {
      const snap = await db.collection("users").doc(String(user.uid)).get();
      if (snap && snap.exists) data = snap.data() || {};
      if (!Object.keys(data).length && user.email) {
        const q = await db.collection("users").where("email", "==", String(user.email).trim()).limit(1).get();
        if (q.size) data = q.docs[0].data() || {};
      }
    } catch (e) { console.warn("load user profile failed", e); }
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
      const byId = await commDoc(k).get();
      if (byId && byId.exists) return k;
    } catch (e) { console.warn("resolve community by id failed", e); }
    try {
      const snap = await db.collection("communities").where("username", "==", k).limit(1).get();
      if (snap && snap.size) return String(snap.docs[0].id || k);
    } catch (e) { console.warn("resolve community by username failed", e); }
    return k;
  }

  async function resolveCommunity() {
    const rawKey = activeCommunityId();
    const cid = await resolveCommunityDocId(rawKey);
    state.communityId = cid;
    const profile = state.profile || {};
    const names = Array.isArray(profile.communityNames) ? profile.communityNames : [];
    const ids = Array.isArray(profile.communityIds) ? profile.communityIds : [];
    let name = "";
    const idx = ids.map((x) => String(x || "").trim()).indexOf(String(cid).trim());
    if (idx >= 0 && names[idx]) name = String(names[idx]);
    if (!name && profile.communityName) name = String(profile.communityName);
    if (!name && cid && cid !== "default") {
      try {
        const snap = await commDoc(cid).get();
        if (snap && snap.exists) name = String((snap.data() || {}).name || "").trim();
      } catch (e) { /* 忽略 */ }
      if (!name) {
        try {
          const q = await db.collection("communities").where("username", "==", String(cid)).limit(1).get();
          if (q && q.size) name = String((q.docs[0].data() || {}).name || "").trim();
        } catch (e) { /* 忽略 */ }
      }
    }
    state.communityName = name;
    if (el.communityName) el.communityName.textContent = name || cid || "社區智慧系統平台";
  }

  /* ------------------------------------------------------------------ */
  /* 資料載入                                                            */
  /* ------------------------------------------------------------------ */
  async function loadData() {
    const cid = state.communityId;
    if (!cid) return;
    const [cfgSnap, coursesSnap, recordsSnap] = await Promise.all([
      configRef(cid).get().catch(() => null),
      commDoc(cid).collection("courses").get().catch(() => null),
      commDoc(cid).collection("courseRecords").where("uid", "==", String(state.targetUid)).get().catch(() => null),
    ]);

    const cfg = cfgSnap && cfgSnap.exists ? (cfgSnap.data() || {}) : {};
    state.tabs = Array.isArray(cfg.tabs) && cfg.tabs.length
      ? cfg.tabs.map((t) => ({ key: String((t && t.key) || "").trim(), label: String((t && t.label) || "").trim() }))
          .filter((t) => t.key && t.label)
      : DEFAULT_TABS.slice();

    const courses = [];
    if (coursesSnap) coursesSnap.forEach((d) => courses.push(Object.assign({ id: d.id }, d.data() || {})));
    courses.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) ||
      String(a.title || "").localeCompare(String(b.title || "")));
    state.courses = courses;

    const recMap = {};
    const recList = [];
    if (recordsSnap) {
      recordsSnap.forEach((d) => {
        const r = Object.assign({ id: d.id }, d.data() || {});
        recMap[String(r.courseId || "")] = r;
        recList.push(r);
      });
    }
    state.records = recMap;
    state.recordList = recList;

    if (state.targetUid !== String(state.user && state.user.uid)) {
      await loadTargetName();
      if (!state.targetName && recList.length) state.targetName = String(recList[0].userName || "").trim();
      if (!state.targetName) state.targetName = state.targetUid;
    } else {
      state.targetName = state.userName;
    }
  }

  function configRef(cid) { return commDoc(cid).collection("courseConfig").doc("config"); }

  async function loadTargetName() {
    try {
      const snap = await db.collection("users").doc(String(state.targetUid)).get();
      if (snap && snap.exists) {
        const d = snap.data() || {};
        state.targetName = String(d.displayName || d.name || d.fullName || "").trim();
      }
    } catch (e) { /* 忽略 */ }
  }

  /* ------------------------------------------------------------------ */
  /* 畫面呈現                                                            */
  /* ------------------------------------------------------------------ */
  function statusOf(course, r) {
    if (r && r.signatureDataUrl) return { label: "已完成簽名", cls: "ok" };
    if (r && r.quizScore != null && r.quizPassed === false) return { label: "測驗未通過", cls: "warn" };
    if (r && r.completed) return { label: "待簽名", cls: "warn" };
    if (r) return { label: "學習中", cls: "" };
    return { label: "未開始", cls: "" };
  }

  function summaryHtml() {
    const recs = state.recordList;
    const totalWatched = recs.reduce((a, r) => a + (Number(r && r.watchedSeconds) || 0), 0);
    const completed = recs.filter((r) => r && r.completed === true).length;
    const passed = recs.filter((r) => r && r.quizPassed === true).length;
    const scores = recs.map((r) => (r ? r.quizScore : null))
      .filter((v) => v != null && v !== "" && Number.isFinite(Number(v))).map(Number);
    const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;

    const totalCourses = state.courses.length;
    const isSelf = state.targetUid === String(state.user && state.user.uid);
    const who = isSelf ? "本人" : String(state.targetName || state.targetUid || "");

    return '<section class="wc-card">' +
      '<div class="hd"><h2>學習彙總</h2><p>' + esc(who) + '　·　共 ' + totalCourses + ' 門課程</p></div>' +
      '<div class="wp-stats">' +
      '  <div class="wp-stat"><div class="n">' + esc(fmtDur(totalWatched)) + '</div><div class="l">上課總時數</div></div>' +
      '  <div class="wp-stat"><div class="n">' + completed + ' / ' + totalCourses + '</div><div class="l">已完成課程</div></div>' +
      '  <div class="wp-stat"><div class="n">' + passed + '</div><div class="l">通過測驗</div></div>' +
      '  <div class="wp-stat"><div class="n">' + (avg == null ? "—" : avg + " 分") + '</div><div class="l">平均測驗分數</div></div>' +
      '</div></section>';
  }

  function courseCard(course) {
    const r = state.records[String(course.id)] || null;
    const st = statusOf(course, r);
    const need = Math.max(0, Number(course.minSeconds) || 0);
    const watched = r ? fmtDur(r.watchedSeconds) : "—";
    const watchText = need > 0 ? watched + " / 需 " + fmtDur(need) : watched;
    const qs = (Array.isArray(course.questions) ? course.questions : []).filter((x) => x && x.q);
    let quizText;
    if (!qs.length) quizText = "無測驗";
    else if (!r || r.quizScore == null) quizText = "未測驗（及格 " + (Number(course.passScore) || 0) + " 分）";
    else quizText = Number(r.quizScore) + " 分　" + (r.quizPassed ? "・通過" : "・未通過");

    const typeBadge = course.type === "doc"
      ? '<span class="wp-badge doc">文件</span>'
      : '<span class="wp-badge">影片</span>';
    const stCls = "wp-badge" + (st.cls ? " " + st.cls : "");

    return '<div class="wc-card wp-course">' +
      '<div class="wp-course-hd"><div class="t">' + esc(course.title || "未命名課程") + typeBadge +
      '<span class="' + stCls + '">' + esc(st.label) + '</span></div></div>' +
      '<div class="wp-course-rows">' +
      '<div class="r"><span class="k">上課時數</span><span class="v">' + esc(watchText) + '</span></div>' +
      '<div class="r"><span class="k">測驗結果</span><span class="v">' + esc(quizText) + '</span></div>' +
      '<div class="r"><span class="k">最後更新</span><span class="v">' + esc(r ? fmtDate(r.lastViewedAt || r.updatedAt) : "—") + '</span></div>' +
      '</div></div>';
  }

  function render() {
    if (!el.body) return;
    if (!state.ready) { el.body.innerHTML = '<section class="wc-card"><div class="wc-empty">載入中…</div></section>'; return; }
    if (!state.communityId) {
      el.body.innerHTML = '<section class="wc-card"><div class="wc-empty">無法判定所屬社區，請重新登入。</div></section>';
      return;
    }

    const tabs = state.tabs.length ? state.tabs : DEFAULT_TABS.slice();
    const byTab = {};
    state.courses.forEach((c) => { const k = String(c.tab || ""); (byTab[k] = byTab[k] || []).push(c); });

    let html = summaryHtml();
    tabs.forEach((t) => {
      const list = byTab[t.key] || [];
      if (!list.length) return;
      html += '<div class="wp-sec-title">' + esc(t.label) + '（' + list.length + '）</div>' +
        list.map(courseCard).join("");
    });
    const known = tabs.map((t) => t.key);
    const other = state.courses.filter((c) => known.indexOf(String(c.tab || "")) < 0);
    if (other.length) {
      html += '<div class="wp-sec-title">其他</div>' + other.map(courseCard).join("");
    }
    if (!state.courses.length) {
      html += '<section class="wc-card"><div class="wc-empty">本社區尚無課程。</div></section>';
    }
    el.body.innerHTML = html;
  }

  /* ------------------------------------------------------------------ */
  /* 使用者選單                                                          */
  /* ------------------------------------------------------------------ */
  function bindUserChip() {
    if (!el.userChip) return;
    el.userChip.onclick = function (e) {
      if (e) e.stopPropagation();
      if (!el.menu) return;
      el.menu.hidden = !el.menu.hidden;
    };
    document.addEventListener("click", function () { if (el.menu && !el.menu.hidden) el.menu.hidden = true; });
    if (el.signOut) el.signOut.onclick = function () {
      el.signOut.disabled = true;
      auth.signOut().then(function () { location.href = "index.html"; }).catch(function () {
        el.signOut.disabled = false;
      });
    };
  }

  /* ------------------------------------------------------------------ */
  /* 啟動                                                                */
  /* ------------------------------------------------------------------ */
  bindUserChip();
  auth.onAuthStateChanged(async function (user) {
    if (!user) {
      const url = "index.html" + (activeCommunityId() ? "?c=" + encodeURIComponent(activeCommunityId()) : "");
      location.href = url;
      return;
    }
    state.user = user;
    await loadProfile(user);
    await resolveCommunity();
    state.canViewOthers = isSysAdmin(state.profile, user) || isManager(state.profile);
    const reqUid = String(getParam("u") || "").trim();
    state.targetUid = (state.canViewOthers && reqUid) ? reqUid : String(user.uid);
    state.ready = true;
    render();
    try {
      await loadData();
    } catch (e) {
      console.warn("load course pass data failed", e);
      toast("載入課程紀錄失敗，請稍後再試。", true);
    }
    render();
  });
})();
