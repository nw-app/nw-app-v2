(function () {
  "use strict";

  /*
   * 工作人員頁「分頁顯示與權限」設定（全域共用）
   * 由「系統後台 → 帳號 → 工作／幹部」的設定圖示按鈕編輯，
   * 由 worker-duty.js／worker-clean.js 讀取後隱藏未勾選的分頁與子分頁。
   */

  /* 分頁目錄：key 為唯一識別碼，children 代表子分頁 */
  const CATALOG = [
    { key: "punch", label: "首頁" },
    {
      key: "record", label: "打卡", children: [
        { key: "record.checkin", label: "打卡" },
        { key: "record.schedule", label: "班表" },
      ],
    },
    {
      key: "func", label: "功能", children: [
        { key: "func.journal", label: "日誌" },
        {
          key: "func.patrol", label: "巡邏", children: [
            { key: "func.patrol.punch", label: "打卡" },
            { key: "func.patrol.report", label: "巡邏" },
            { key: "func.patrol.record", label: "紀錄" },
            { key: "func.patrol.settings", label: "設定" },
          ],
        },
        {
          key: "func.clean", label: "清潔", children: [
            { key: "func.clean.punch", label: "打卡" },
            { key: "func.clean.report", label: "清潔" },
            { key: "func.clean.record", label: "紀錄" },
            { key: "func.clean.settings", label: "設定" },
          ],
        },
        {
          key: "func.supervise", label: "督勤", children: [
            { key: "func.supervise.punch", label: "打卡" },
            { key: "func.supervise.record", label: "紀錄" },
            { key: "func.supervise.settings", label: "設定" },
          ],
        },
      ],
    },
    {
      key: "duty", label: "勤務", children: [
        { key: "duty.schedule", label: "班表" },
        { key: "duty.punch", label: "打卡" },
        { key: "duty.award", label: "獎懲" },
        { key: "duty.accounts", label: "帳號" },
        { key: "duty.settings", label: "設定" },
      ],
    },
    { key: "course", label: "課程" },
  ];

  /* 兩種範圍（對應系統後台「帳號」的兩個子分頁）與其類別 */
  const SCOPES = {
    worker: { label: "工作", categories: ["總幹事", "秘書", "清潔", "機電", "保全"] },
    company: { label: "幹部", categories: ["督導", "課長", "襄理", "處長", "特助", "協理", "行政"] },
  };

  function flatten(nodes, out) {
    (nodes || []).forEach((n) => {
      out.push(String(n.key));
      if (n.children) flatten(n.children, out);
    });
  }

  const ALL_KEYS = (function () { const out = []; flatten(CATALOG, out); return out; })();

  function defaultKeys() { return ALL_KEYS.slice(); }

  /* 資料結構版本：v2 於「打卡」「勤務」新增子分頁；v3 於「功能」新增「督勤」；v4 於「勤務」新增「獎懲」 */
  const SCHEMA_VERSION = 4;
  const V2_ADDED = {
    "record.checkin": "record",
    "record.schedule": "record",
    "duty.schedule": "duty",
    "duty.punch": "duty",
    "duty.accounts": "duty",
    "duty.settings": "duty",
  };
  const V3_ADDED = {
    "func.supervise": "func",
    "func.supervise.punch": "func",
    "func.supervise.record": "func",
    "func.supervise.settings": "func",
  };
  const V4_ADDED = {
    "duty.award": "duty",
  };
  /* 舊版設定的相容處理：本次新增的子分頁沿用其父層分頁原本的勾選狀態 */
  function migrateRaw(raw) {
    if (!raw || typeof raw !== "object") return raw;
    const ver = Number(raw.version) || 1;
    if (ver >= SCHEMA_VERSION) return raw;
    const out = Object.assign({}, raw, { version: SCHEMA_VERSION });
    Object.keys(SCOPES).forEach((scope) => {
      const src = raw[scope];
      if (!src || typeof src !== "object") return;
      const dst = Object.assign({}, src);
      Object.keys(dst).forEach((cat) => {
        if (!Array.isArray(dst[cat])) return;
        const set = new Set(dst[cat].map(String));
        if (ver < 2) Object.keys(V2_ADDED).forEach((k) => { if (set.has(V2_ADDED[k])) set.add(k); });
        if (ver < 3) Object.keys(V3_ADDED).forEach((k) => { if (set.has(V3_ADDED[k])) set.add(k); });
        if (ver < 4) Object.keys(V4_ADDED).forEach((k) => { if (set.has(V4_ADDED[k])) set.add(k); });
        dst[cat] = Array.from(set);
      });
      out[scope] = dst;
    });
    return out;
  }

  function normalizeData(raw) {
    const out = { worker: {}, company: {} };
    if (raw && typeof raw === "object") {
      Object.keys(SCOPES).forEach((scope) => {
        const src = raw[scope];
        if (!src || typeof src !== "object") return;
        Object.keys(src).forEach((cat) => {
          const arr = src[cat];
          if (Array.isArray(arr)) out[scope][cat] = arr.map((x) => String(x));
        });
      });
    }
    return out;
  }

  /* 取得某類別已勾選的分頁 key；未設定過者預設全部啟用 */
  function enabledKeys(data, scope, category) {
    const cat = String(category || "").trim();
    const d = normalizeData(data);
    const arr = d[scope] && d[scope][cat];
    return new Set(Array.isArray(arr) ? arr : ALL_KEYS);
  }

  function isEnabled(data, scope, category, key) {
    if (ALL_KEYS.indexOf(String(key)) === -1) return true;
    return enabledKeys(data, scope, category).has(String(key));
  }

  function docRef(db) { return db.collection("system_settings").doc("worker_tabs"); }

  async function load(db) {
    if (!db) return normalizeData(null);
    try {
      const snap = await docRef(db).get();
      return snap && snap.exists ? normalizeData(migrateRaw(snap.data())) : normalizeData(null);
    } catch (e) {
      console.warn("load worker tab permissions failed", e);
      return normalizeData(null);
    }
  }

  /* 一次載入後快取，避免同一頁多處重複讀取 */
  let _cache = null;
  let _loading = null;
  function loadCached(db) {
    if (_cache) return Promise.resolve(_cache);
    if (_loading) return _loading;
    _loading = load(db)
      .then((d) => { _cache = normalizeData(d); _loading = null; return _cache; })
      .catch(() => { _loading = null; return normalizeData(null); });
    return _loading;
  }
  function clearCache() { _cache = null; _loading = null; }

  async function save(db, data) {
    const payload = normalizeData(data);
    payload.version = SCHEMA_VERSION;
    try {
      const FV = window.firebase && window.firebase.firestore && window.firebase.firestore.FieldValue;
      if (FV && FV.serverTimestamp) payload.updatedAt = FV.serverTimestamp();
      else payload.updatedAt = new Date();
    } catch { payload.updatedAt = new Date(); }
    await docRef(db).set(payload, { merge: false });
  }

  window.NwWorkerTabs = {
    CATALOG,
    SCOPES,
    ALL_KEYS,
    defaultKeys,
    normalizeData,
    enabledKeys,
    isEnabled,
    load,
    loadCached,
    clearCache,
    save,
  };
})();
