/*!
 * parking-space.js — 車位管理模組
 * 命名空間：window.NwParkingSpace = { UI: { renderAdminPage(container, ctx) }, cleanup() }
 *
 * 內容：以「車位」為主角管理社區內所有停車位。
 *   車位類別＝子分頁（預設「汽車」，可於「設定」以汽車為範本新增如「機車」「自行車」，名稱可自訂）。
 *   車位性質：一般／殘障／婦幼／油電／重機／其他（可於設定增減）。
 * 資料（Firestore）：
 *   communities/{cid}/parkingSpaces/{id}          車位
 *   communities/{cid}/parkingSpaceConfig/config   設定（自訂車位類別、性質選項）
 * 連通：
 *   - 住戶造冊（users）           → 使用人／區權人下拉（戶號＋姓名）
 *   - 財報系統（financeConfig）   → 費用名目對應（如汽車車位清潔費）
 *   - 綠色停車（parking_spots）   → 同步車位至綠色停車
 *   - 住戶造冊車位資訊           → 由 admin.js 讀取本模組 parkingSpaces
 * 供「後台內嵌（admin.js）」使用。
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* 常數                                                                */
  /* ------------------------------------------------------------------ */

  var BASE_CAT = "汽車";          // 基底車位類別（固定第一子分頁，不可刪除）
  var SETTINGS_TAB = "__settings__";
  var DEFAULT_NATURES = ["一般", "殘障", "婦幼", "油電", "重機", "其他"];
  var DEFAULT_CONFIG = { categories: [], natures: DEFAULT_NATURES.slice() };
  var NONE_FEE = "（不設定）";
  // 車輛資訊下拉選單選項（停放該車位的車輛）
  var DEFAULT_VEHICLE_BRANDS = [
    "Toyota 豐田", "Honda 本田", "Nissan 日產", "Mazda 馬自達", "Mitsubishi 三菱",
    "Ford 福特", "Hyundai 現代", "Kia 起亞", "Volkswagen 福斯", "Skoda 斯柯達",
    "BMW", "Mercedes-Benz 賓士", "Audi 奧迪", "Lexus 凌志", "Volvo 富豪",
    "Subaru 速霸陸", "Suzuki 鈴木", "Tesla 特斯拉", "MG", "Luxgen 納智捷",
    "CMC 中華", "KYMCO 光陽", "SYM 三陽", "YAMAHA 山葉", "Gogoro", "其他",
  ];
  var DEFAULT_VEHICLE_TYPES = ["轎車", "休旅車", "廂型車", "貨車", "電動車", "大型重型機車", "重型機車", "輕型機車", "其他"];

  /* ------------------------------------------------------------------ */
  /* 共用工具                                                            */
  /* ------------------------------------------------------------------ */

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function toStr(v) {
    return String(v == null ? "" : v).trim();
  }

  function toNumOrNull(v) {
    var s = toStr(v);
    if (s === "") return null;
    var n = Number(s);
    return Number.isNaN(n) ? null : n;
  }

  function pad2(n) { return String(n).padStart(2, "0"); }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function genId() {
    return "ps_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function toast(msg, isErr) {
    var tEl = document.getElementById("toast");
    if (!tEl) { if (isErr) console.warn("[parking-space]", msg); return; }
    tEl.textContent = String(msg || "");
    tEl.classList.add("show");
    tEl.style.background = isErr ? "rgba(220,38,38,.95)" : "rgba(17,24,39,.92)";
    tEl.style.color = "#fff";
    tEl.style.zIndex = "999999";
    window.clearTimeout(tEl._psT);
    tEl._psT = window.setTimeout(function () {
      tEl.classList.remove("show");
      tEl.textContent = "";
    }, 2000);
  }

  function getDb() {
    var fb = window.firebase;
    return fb && fb.firestore ? fb.firestore() : null;
  }

  function serverTs() {
    var fb = window.firebase;
    if (fb && fb.firestore && fb.firestore.FieldValue && fb.firestore.FieldValue.serverTimestamp) {
      return fb.firestore.FieldValue.serverTimestamp();
    }
    return Date.now();
  }

  function tsToDateStr(ts) {
    if (!ts) return "";
    try {
      var d = null;
      if (typeof ts.toDate === "function") d = ts.toDate();
      else if (typeof ts === "number") d = new Date(ts);
      else if (typeof ts === "string") d = new Date(ts);
      if (!d || isNaN(d.getTime())) return "";
      return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
        " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    } catch (e) { return ""; }
  }

  /* ------------------------------------------------------------------ */
  /* 樣式（僅注入一次，全部以 ps- 前綴避免衝突）                          */
  /* ------------------------------------------------------------------ */

  function ensureStyles() {
    if (document.getElementById("psStyles")) return;
    var st = document.createElement("style");
    st.id = "psStyles";
    st.textContent = [
      ".ps-page .card-bd{gap:14px;}",
      ".ps-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;}",
      ".ps-field{display:inline-flex;align-items:center;gap:6px;font-size:calc(12px * var(--fs, 1));font-weight:800;color:#374151;}",
      ".ps-field select{padding:8px 10px;border-radius:10px;border:1px solid rgba(17,24,39,.16);font-weight:700;background:#fff;}",
      ".ps-hint{font-size:calc(12px * var(--fs, 1));font-weight:800;color:#6b7280;}",
      ".ps-stat-grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));}",
      ".ps-stat{padding:12px 14px;border-radius:16px;background:#fff;border:1px solid rgba(17,24,39,.10);box-shadow:0 8px 22px rgba(17,24,39,.05);}",
      ".ps-stat .k{font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;}",
      ".ps-stat .v{margin-top:4px;font-size:calc(20px * var(--fs, 1));font-weight:900;}",
      ".ps-table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:14px;border:1px solid rgba(17,24,39,.10);background:#fff;}",
      ".ps-table{width:100%;border-collapse:collapse;font-size:calc(13px * var(--fs, 1));}",
      ".ps-table th,.ps-table td{padding:10px 12px;border-bottom:1px solid rgba(17,24,39,.08);text-align:left;white-space:nowrap;}",
      ".ps-table th{font-size:calc(11px * var(--fs, 1));font-weight:900;color:#6b7280;background:rgba(17,24,39,.03);}",
      ".ps-table td.num{text-align:right;font-variant-numeric:tabular-nums;}",
      ".ps-table tbody tr:hover{background:rgba(17,24,39,.02);}",
      ".ps-tag{display:inline-block;padding:1px 8px;border-radius:999px;font-size:calc(11px * var(--fs, 1));font-weight:900;background:rgba(29,78,216,.12);color:#1d4ed8;}",
      ".ps-tag.owner{background:rgba(21,128,61,.14);color:#15803d;}",
      ".ps-tag.renter{background:rgba(180,83,9,.14);color:#b45309;}",
      ".ps-tag.fee{background:rgba(107,114,128,.14);color:#4b5563;}",
      ".ps-tag.synced{background:rgba(21,128,61,.14);color:#15803d;}",
      ".ps-empty{padding:18px;text-align:center;color:#9ca3af;font-weight:800;}",
      ".ps-ops{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap;}",
      ".ps-cat-list{display:flex;flex-direction:column;gap:8px;}",
      ".ps-cat-item{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:12px;border:1px solid rgba(17,24,39,.10);background:#fff;}",
      ".ps-cat-item .name{font-weight:900;flex:1;min-width:0;}",
      ".ps-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}",
      ".ps-inline input{padding:9px 12px;border-radius:10px;border:1px solid rgba(17,24,39,.16);font-weight:700;min-width:180px;}",
      ".ps-nature-tags{display:flex;flex-wrap:wrap;gap:8px;}",
      ".ps-nature-chip{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:999px;background:rgba(17,24,39,.06);font-weight:800;}",
      ".ps-nature-chip button{border:0;background:transparent;cursor:pointer;color:#b91c1c;font-weight:900;font-size:calc(14px * var(--fs, 1));line-height:1;}",
      ".ps-loading{padding:24px;text-align:center;color:#6b7280;font-weight:800;}",
      ".ps-sec-title{font-weight:900;font-size:calc(14px * var(--fs, 1));margin:0 0 8px;}",
      ".ps-sec{padding:14px;border-radius:16px;border:1px solid rgba(17,24,39,.10);background:#fff;}",
      ".ps-modal-wrap{position:fixed;inset:0;z-index:1000000;display:flex;align-items:center;justify-content:center;}",
      ".ps-modal-bd{position:absolute;inset:0;background:rgba(17,24,39,.5);}",
      ".ps-modal{position:relative;width:min(94vw,560px);max-height:92vh;overflow:auto;background:#fff;border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.35);padding:20px;}",
      ".ps-modal h3{margin:0 0 14px;font-size:calc(16px * var(--fs, 1));}",
      ".ps-form{display:grid;gap:12px;grid-template-columns:1fr 1fr;}",
      ".ps-form .full{grid-column:1 / -1;}",
      ".ps-form label{display:block;font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;margin-bottom:4px;}",
      ".ps-form input,.ps-form select{width:100%;padding:10px 12px;border-radius:12px;border:1px solid rgba(17,24,39,.16);font-weight:700;box-sizing:border-box;}",
      ".ps-modal-ft{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;}",
    ].join("\n");
    document.head.appendChild(st);
  }

  /* ------------------------------------------------------------------ */
  /* 狀態                                                                */
  /* ------------------------------------------------------------------ */

  var S = {
    db: null,
    cid: "",
    communityName: "",
    role: "viewer",
    uid: "",
    userName: "",
    canWrite: false,
    container: null,
    tab: BASE_CAT,
    filterNature: "",
    spaces: [],
    config: null,
    residents: [],
    feeCats: [NONE_FEE],
    financeSpaceUsers: {},
    checked: {},
    unsub: { spaces: null, config: null, residents: null, finance: null, feeExtras: null },
    ready: false,
    handler: null,
    navHandler: null,
    boundContainer: null,
  };

  /* ------------------------------------------------------------------ */
  /* 資料存取                                                            */
  /* ------------------------------------------------------------------ */

  function spaceCol() {
    return S.db.collection("communities").doc(S.cid).collection("parkingSpaces");
  }

  function spaceDoc(id) {
    return id ? spaceCol().doc(id) : spaceCol().doc();
  }

  function configDoc() {
    return S.db.collection("communities").doc(S.cid).collection("parkingSpaceConfig").doc("config");
  }

  function cfgList(key) {
    var arr = S.config ? S.config[key] : null;
    if (Array.isArray(arr)) return arr.slice();
    return (DEFAULT_CONFIG[key] || []).slice();
  }

  /** 所有車位類別：固定「汽車」在最前，其後為社區自訂類別 */
  function categories() {
    var custom = cfgList("categories").map(toStr).filter(function (x) { return x && x !== BASE_CAT; });
    var seen = {};
    var out = [BASE_CAT];
    seen[BASE_CAT] = 1;
    custom.forEach(function (c) {
      if (!seen[c]) { seen[c] = 1; out.push(c); }
    });
    return out;
  }

  function natures() {
    var list = cfgList("natures").map(toStr).filter(Boolean);
    return list.length ? list : DEFAULT_NATURES.slice();
  }

  function saveConfig(partial) {
    return configDoc().set(Object.assign({}, partial, { updatedAt: serverTs() }), { merge: true });
  }

  /* ------------------------------------------------------------------ */
  /* 訂閱                                                                */
  /* ------------------------------------------------------------------ */

  function stopUnsub(key) {
    if (S.unsub[key]) {
      try { S.unsub[key](); } catch (e) { /* 忽略 */ }
      S.unsub[key] = null;
    }
  }

  function subscribeSpaces() {
    stopUnsub("spaces");
    S.unsub.spaces = spaceCol().onSnapshot(function (snap) {
      S.spaces = (snap && snap.docs ? snap.docs : []).map(function (d) {
        var v = d.data() || {};
        return Object.assign({ id: d.id }, v);
      });
      render();
    }, function () { toast("讀取車位資料失敗", true); });
  }

  function subscribeConfig() {
    stopUnsub("config");
    S.unsub.config = configDoc().onSnapshot(function (doc) {
      S.config = (doc && doc.exists && doc.data()) ? doc.data() : {};
      render();
    }, function () { /* 無設定檔時沿用預設 */ });
  }

  function subscribeResidents() {
    stopUnsub("residents");
    var seen = {};
    var apply = function (snap) {
      (snap && snap.docs ? snap.docs : []).forEach(function (d) {
        var v = d.data() || {};
        var role = toStr(v.role);
        if (role && role !== "resident" && role !== "住戶" && role !== "居民" && role !== "住戶帳號") return;
        if (toStr(v.status) === "pending") return;
        var unit = toStr(v.houseNo || v.unit);
        var name = toStr(v.displayName || v.name || v.email || v.username);
        seen[d.id] = {
          id: d.id,
          unit: unit,
          unitNo: toStr(v.unitNo),
          name: name,
          label: [unit, name].filter(Boolean).join(" ") || name,
        };
      });
      S.residents = Object.keys(seen).map(function (k) { return seen[k]; }).sort(function (a, b) {
        return String(a.label || "").localeCompare(String(b.label || ""), "zh-Hant");
      });
      render();
    };
    var u1 = S.db.collection("users").where("community", "==", S.cid).onSnapshot(apply, function () {});
    var u2 = S.db.collection("users").where("communityIds", "array-contains", S.cid).onSnapshot(apply, function () {});
    S.unsub.residents = function () { try { u1(); } catch (e) {} try { u2(); } catch (e) {} };
  }

  function subscribeFinanceCfg() {
    stopUnsub("finance");
    var ref = S.db.collection("communities").doc(S.cid).collection("financeConfig").doc("config");
    S.unsub.finance = ref.onSnapshot(function (doc) {
      var v = (doc && doc.exists && doc.data()) ? doc.data() : {};
      var fees = Array.isArray(v.feeCategories) ? v.feeCategories.slice() : [];
      var list = ["管理費"].concat(fees.filter(function (x) { return toStr(x) && toStr(x) !== "管理費"; }));
      S.feeCats = [NONE_FEE].concat(list.map(toStr));
      render();
    }, function () { /* 財報尚未初始化時僅提供「不設定」 */ });
  }

  /** 財報系統額外費用名目：反查「已選車位 → 綁定住戶」，供車位列表顯示使用人（戶號 姓名） */
  function subscribeFeeExtras() {
    stopUnsub("feeExtras");
    var ref = S.db.collection("communities").doc(S.cid).collection("financeFeeExtra");
    S.unsub.feeExtras = ref.onSnapshot(function (snap) {
      var map = {};
      (snap && snap.docs ? snap.docs : []).forEach(function (d) {
        var v = d.data() || {};
        var uid = toStr(v.userId || d.id);
        var r = S.residents.find(function (x) { return x.id === uid; });
        var unit = toStr(v.unit) || (r ? toStr(r.unit) : "");
        var name = toStr(v.name) || (r ? toStr(r.name) : "");
        var label = [unit, name].filter(Boolean).join(" ") || name;
        if (!label) return;
        (Array.isArray(v.items) ? v.items : []).forEach(function (it) {
          (Array.isArray(it && it.spaces) ? it.spaces : []).forEach(function (sid) {
            var key = toStr(sid);
            if (key) map[key] = { unit: unit, name: name, label: label };
          });
        });
      });
      S.financeSpaceUsers = map;
      render();
    }, function () { S.financeSpaceUsers = {}; });
  }

  function cleanup() {
    stopUnsub("spaces");
    stopUnsub("config");
    stopUnsub("residents");
    stopUnsub("finance");
    stopUnsub("feeExtras");
    S.ready = false;
    if (S.boundContainer && S.handler) {
      try { S.boundContainer.removeEventListener("click", S.handler); } catch (e) {}
      try { S.boundContainer.removeEventListener("change", S.handler); } catch (e) {}
    }
    S.boundContainer = null;
    S.handler = null;
    var nav = getSubnav();
    if (nav && S.navHandler) {
      try { nav.removeEventListener("click", S.navHandler); } catch (e) {}
      try { nav.innerHTML = ""; } catch (e) {}
    }
    S.navHandler = null;
  }
  window.__nwParkingSpaceCleanup = cleanup;

  /* ------------------------------------------------------------------ */
  /* 車位查詢 / 呈現輔助                                                  */
  /* ------------------------------------------------------------------ */

  function spacesOf(cat) {
    return S.spaces.filter(function (s) { return toStr(s.category) === cat; });
  }

  function periodText(s) {
    var a = toStr(s.startDate);
    var b = toStr(s.endDate);
    if (!a && !b) return "—";
    return (a || "未定") + " ~ " + (b || "未定");
  }

  function natureOf(s) {
    return toStr(s.nature) || "一般";
  }

  /** 車位類別＋性質 → 綠色停車 parking_spots.type */
  function mapGreenType(cat, nature) {
    var n = toStr(nature);
    if (n.indexOf("殘障") !== -1 || n.indexOf("身心") !== -1) return "handicap";
    if (n.indexOf("油電") !== -1 || n.indexOf("電動") !== -1 || n.indexOf("充電") !== -1) return "ev";
    if (n.indexOf("重機") !== -1) return "motorcycle";
    if (cat === "機車") return "motorcycle";
    if (cat === "自行車") return "eco";
    return "general";
  }

  function sortedSpaces(list) {
    return list.slice().sort(function (a, b) {
      var an = toNumOrNull(a.seqNo);
      var bn = toNumOrNull(b.seqNo);
      if (an != null && bn != null && an !== bn) return an - bn;
      if ((an != null) !== (bn != null)) return an != null ? -1 : 1;
      var as = toStr(a.seqNo);
      var bs = toStr(b.seqNo);
      if (as !== bs) return as.localeCompare(bs, "zh-Hant");
      return toStr(a.spaceNo).localeCompare(toStr(b.spaceNo), "zh-Hant");
    });
  }

  /** 目前子分頁＋性質篩選後可見的車位（排序後） */
  function visibleSpaces(cat) {
    var list = spacesOf(cat);
    if (S.filterNature) {
      list = list.filter(function (s) { return natureOf(s) === S.filterNature; });
    }
    return sortedSpaces(list);
  }

  /* ------------------------------------------------------------------ */
  /* 畫面                                                                */
  /* ------------------------------------------------------------------ */

  function chipSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M6.5 4.5h11A2 2 0 0 1 19.5 6.5v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>' +
      '<path d="M10 17V7.2h2.9a2.9 2.9 0 0 1 0 5.8H10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>";
  }

  /* 將本社區車位的車輛資訊同步至本機快取，供「車道辨識」（parking-v2.html）
     自動帶入車輛車牌／車位；鍵名 ps_vehicles_<社區ID>，各社區獨立。 */
  function mirrorVehicles() {
    try {
      var list = S.spaces.map(function (s) {
        return {
          plate: toStr(s.plate),
          spaceNo: toStr(s.spaceNo),
          vehicleBrand: toStr(s.vehicleBrand),
          vehicleType: toStr(s.vehicleType),
          category: toStr(s.category) || BASE_CAT,
          area: toStr(s.area),
        };
      }).filter(function (v) { return v.plate || v.spaceNo; });
      localStorage.setItem("ps_vehicles_" + (toStr(S.cid) || "default"), JSON.stringify(list));
    } catch (e) { /* 忽略快取寫入失敗（如隱私模式） */ }
  }

  function render() {
    mirrorVehicles();
    if (!S.ready || !S.container) return;
    var cats = categories();
    if (S.tab !== SETTINGS_TAB && cats.indexOf(S.tab) === -1) S.tab = BASE_CAT;
    var body = (S.tab === SETTINGS_TAB) ? renderSettings() : renderCategory(S.tab);
    S.container.innerHTML = cardHtml(body);
  }

  function cardHtml(body) {
    renderTabs();
    var bar = S.canWrite ? "" :
      '<div class="ps-toolbar"><span class="ps-tag" style="background:rgba(107,114,128,.12);color:#4b5563;">唯讀</span></div>';
    return '<section class="card ps-page">' +
      '<div class="card-hd">' +
      '<div class="left">' +
      '<div class="chip" aria-hidden="true">' + chipSvg() + "</div>" +
      '<div style="min-width:0;">' +
      "<h2>車位管理</h2>" +
      "<p>社區車位以「車位」為主角管理；使用人／區權人連通住戶造冊，費用名目連通財報系統，並可同步至綠色停車。</p>" +
      "</div>" +
      "</div>" +
      "</div>" +
      '<div class="card-bd ps-bd">' + bar + body + "</div>" +
      "</section>";
  }

  function getSubnav() {
    return document.getElementById("subnav");
  }

  /** 子分頁按鈕（車位類別＋設定）顯示於頁面上方的子分頁列 */
  function renderTabs() {
    var nav = getSubnav();
    if (!nav) return;
    var cats = categories();
    var tabBtn = function (key, label, on) {
      return '<button class="btn btn-sm' + (on ? " btn-primary" : "") + '" type="button" data-ps-tab="' +
        esc(key) + '">' + esc(label) + "</button>";
    };
    nav.innerHTML = cats.map(function (c) { return tabBtn(c, c, S.tab === c); }).join("") +
      tabBtn(SETTINGS_TAB, "設定", S.tab === SETTINGS_TAB);
  }

  function renderCategory(cat) {
    var list = visibleSpaces(cat);
    var all = spacesOf(cat);
    var setUser = all.filter(function (s) { return toStr(s.userName) || toStr(s.ownerName); }).length;
    var synced = all.filter(function (s) { return toStr(s.parkingSpotId); }).length;

    var natureOpts = '<option value="">全部性質</option>' + natures().map(function (n) {
      return '<option value="' + esc(n) + '"' + (S.filterNature === n ? " selected" : "") + ">" + esc(n) + "</option>";
    }).join("");
    var checkedCount = list.filter(function (s) { return S.checked[s.id]; }).length;
    var toolbar = '<div class="ps-toolbar">' +
      '<label class="ps-field">性質 <select data-ps-nature>' + natureOpts + "</select></label>" +
      '<span style="flex:1"></span>' +
      '<button class="btn btn-sm" type="button" data-ps-vehicles="1">車輛管理</button>' +
      (S.canWrite ? '<button class="btn btn-sm btn-danger" type="button" data-ps-del-selected="1"' + (checkedCount ? "" : " disabled") + ">刪除選取" + (checkedCount ? "（" + checkedCount + "）" : "") + "</button>" : "") +
      (S.canWrite ? '<button class="btn btn-sm" type="button" data-ps-import="1" data-ps-cat="' + esc(cat) + '">⇪ 批次匯入</button>' : "") +
      (S.canWrite ? '<button class="btn btn-sm btn-primary" type="button" data-ps-add="1" data-ps-cat="' + esc(cat) + '">＋ 新增車位</button>' : "") +
      "</div>";

    var stats = '<div class="ps-stat-grid">' +
      stat("車位總數", String(all.length)) +
      stat("已設定使用人／區權人", String(setUser)) +
      stat("已同步綠色停車", String(synced)) +
      "</div>";

    var allChecked = list.length > 0 && checkedCount === list.length;
    var checkAllTh = S.canWrite
      ? '<th style="width:36px;text-align:center;"><input type="checkbox" data-ps-check-all="1"' + (allChecked ? " checked" : "") + ' title="全選" /></th>'
      : "";
    var rows = list.map(function (s) { return spaceRow(cat, s); }).join("");
    var table = '<div class="ps-table-wrap"><table class="ps-table"><thead><tr>' +
      checkAllTh +
      "<th>序號</th><th>區域</th><th>車位編號</th><th>性質</th><th>使用人</th><th>區權人</th><th>使用期間</th><th>更新日期</th><th style=\"text-align:right\">操作</th>" +
      "</tr></thead><tbody>" +
      (rows || '<tr><td colspan="' + (S.canWrite ? 10 : 9) + '" class="ps-empty">此類別尚無車位，點「＋ 新增車位」開始建立。</td></tr>') +
      "</tbody></table></div>";

    var hint = '<div class="ps-hint">「' + esc(cat) + '」車位列表。使用人可為區權人或承租人；使用期間採起用日／到期日（可留空表永久或待定）。</div>';
    return stats + toolbar + hint + table;
  }

  function stat(k, v) {
    return '<div class="ps-stat"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + "</div></div>";
  }

  function spaceRow(cat, s) {
    var id = esc(s.id);
    var userType = s.userType === "renter" ? "承租人" : "區權人";
    var userTagClass = s.userType === "renter" ? "renter" : "owner";
    var owner = toStr(s.ownerName);
    var spaceNo = toStr(s.spaceNo) || "—";
    var area = toStr(s.area);
    var period = periodText(s);
    var updated = tsToDateStr(s.updatedAt) || "—";

    var spaceCell = esc(spaceNo);

    /* 使用人：顯示「財報系統」綁定此車位的住戶（費用名目已選車位反查：戶號 姓名） */
    var bound = S.financeSpaceUsers[s.id];
    var userCell = '<span class="ps-tag ' + userTagClass + '">' + userType + "</span> " +
      (bound && bound.label ? esc(bound.label) : '<span style="color:#9ca3af;">未設定</span>');

    var syncTag = toStr(s.parkingSpotId)
      ? '<span class="ps-tag synced">已同步</span>'
      : "";

    var ops = S.canWrite
      ? '<div class="ps-ops">' +
        '<button class="btn btn-sm btn-primary" type="button" data-ps-edit="' + id + '">編輯</button>' +
        '<button class="btn btn-sm" type="button" data-ps-sync="' + id + '">' + (toStr(s.parkingSpotId) ? "重新同步" : "同步綠色停車") + "</button>" +
        '<button class="btn btn-sm btn-danger" type="button" data-ps-del="' + id + '">刪除</button>' +
        "</div>"
      : '<div class="ps-ops">' + (syncTag || '<span style="color:#9ca3af;">唯讀</span>') + "</div>";

    return "<tr>" +
      (S.canWrite ? '<td class="ps-check" style="text-align:center;"><input type="checkbox" data-ps-check="' + id + '"' + (S.checked[s.id] ? " checked" : "") + " /></td>" : "") +
      '<td class="num">' + esc(toStr(s.seqNo) || "—") + "</td>" +
      "<td>" + (area ? esc(area) : '<span style="color:#9ca3af;">—</span>') + "</td>" +
      "<td>" + spaceCell + "</td>" +
      "<td>" + esc(natureOf(s)) + "</td>" +
      "<td>" + userCell + "</td>" +
      "<td>" + (owner ? esc(owner) : '<span style="color:#9ca3af;">—</span>') + "</td>" +
      "<td>" + esc(period) + "</td>" +
      "<td>" + esc(updated) + "</td>" +
      "<td>" + ops + "</td>" +
      "</tr>";
  }

  /* --------------------------- 設定 ---------------------------------- */

  function renderSettings() {
    var cats = cfgList("categories").map(toStr).filter(function (x) { return x && x !== BASE_CAT; });
    var natList = natures();

    var catItems = cats.length
      ? cats.map(function (c) {
        return '<div class="ps-cat-item"><span class="name">' + esc(c) + "</span>" +
          '<button class="btn btn-sm" type="button" data-ps-cat-ren="' + esc(c) + '">改名</button>' +
          '<button class="btn btn-sm btn-danger" type="button" data-ps-cat-del="' + esc(c) + '">刪除</button></div>';
      }).join("")
      : '<div class="ps-hint">尚無自訂車位類別（預設僅「汽車」）。</div>';

    var natChips = natList.map(function (n) {
      return '<span class="ps-nature-chip">' + esc(n) +
        (S.canWrite ? '<button type="button" data-ps-nat-del="' + esc(n) + '" title="移除">×</button>' : "") +
        "</span>";
    }).join("");

    return '<div class="ps-sec">' +
      '<div class="ps-sec-title">車位類別（子分頁）</div>' +
      '<div class="ps-hint">以「汽車」為範本新增子分頁，例如「機車」「自行車」；名稱可自訂。固定類別「汽車」不可刪除。</div>' +
      (S.canWrite
        ? '<div class="ps-inline" style="margin:10px 0;"><input id="psNewCat" placeholder="輸入新類別名稱，例如：機車" /><button class="btn btn-sm btn-primary" type="button" data-ps-cat-add="1">＋ 新增類別</button></div>'
        : "") +
      '<div class="ps-cat-list">' + catItems + "</div>" +
      "</div>" +
      '<div class="ps-sec">' +
      '<div class="ps-sec-title">車位性質選項</div>' +
      '<div class="ps-hint">用於車位列表的「性質」欄位與篩選（例如：一般／殘障／婦幼／油電／重機／其他）。</div>' +
      (S.canWrite
        ? '<div class="ps-inline" style="margin:10px 0;"><input id="psNewNat" placeholder="輸入新性質，例如：充電" /><button class="btn btn-sm btn-primary" type="button" data-ps-nat-add="1">＋ 新增性質</button></div>'
        : "") +
      '<div class="ps-nature-tags">' + natChips + "</div>" +
      "</div>";
  }

  /* ------------------------------------------------------------------ */
  /* 事件綁定（採用容器事件委派，只綁一次）                               */
  /* ------------------------------------------------------------------ */

  function bindEvents(container) {
    if (S.boundContainer === container && S.handler) return;
    if (S.boundContainer && S.handler) {
      try { S.boundContainer.removeEventListener("click", S.handler); } catch (e) {}
      try { S.boundContainer.removeEventListener("change", S.handler); } catch (e) {}
    }
    var onClick = function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      var vehBtn = t.closest("[data-ps-vehicles]");
      if (vehBtn) { openVehicleManagerModal(); return; }
      var addBtn = t.closest("[data-ps-add]");
      if (addBtn) {
        openSpaceModal(null, addBtn.getAttribute("data-ps-cat") || S.tab);
        return;
      }
      var impBtn = t.closest("[data-ps-import]");
      if (impBtn) {
        openImportModal(impBtn.getAttribute("data-ps-cat") || S.tab);
        return;
      }
      var editBtn = t.closest("[data-ps-edit]");
      if (editBtn) {
        var eid = editBtn.getAttribute("data-ps-edit");
        var sp = S.spaces.find(function (x) { return x.id === eid; });
        if (sp) openSpaceModal(sp, sp.category || S.tab);
        return;
      }
      var delBtn = t.closest("[data-ps-del]");
      if (delBtn) { removeSpace(delBtn.getAttribute("data-ps-del")); return; }
      var delSelBtn = t.closest("[data-ps-del-selected]");
      if (delSelBtn) { removeSpaces(Object.keys(S.checked)); return; }
      var syncBtn = t.closest("[data-ps-sync]");
      if (syncBtn) {
        var sid = syncBtn.getAttribute("data-ps-sync");
        var ss = S.spaces.find(function (x) { return x.id === sid; });
        if (ss) syncToGreenParking(ss);
        return;
      }
      var catAdd = t.closest("[data-ps-cat-add]");
      if (catAdd) { addCategory(); return; }
      var catRen = t.closest("[data-ps-cat-ren]");
      if (catRen) { renameCategory(catRen.getAttribute("data-ps-cat-ren")); return; }
      var catDel = t.closest("[data-ps-cat-del]");
      if (catDel) { removeCategory(catDel.getAttribute("data-ps-cat-del")); return; }
      var natAdd = t.closest("[data-ps-nat-add]");
      if (natAdd) { addNature(); return; }
      var natDel = t.closest("[data-ps-nat-del]");
      if (natDel) { removeNature(natDel.getAttribute("data-ps-nat-del")); return; }
    };
    var onChange = function (e) {
      var t = e.target;
      if (t && t.matches && t.matches("[data-ps-nature]")) {
        S.filterNature = String(t.value || "");
        render();
        return;
      }
      if (t && t.matches && t.matches("[data-ps-check-all]")) {
        var ids = visibleSpaces(S.tab).map(function (s) { return s.id; });
        ids.forEach(function (id) { if (t.checked) S.checked[id] = 1; else delete S.checked[id]; });
        render();
        return;
      }
      if (t && t.matches && t.matches("[data-ps-check]")) {
        var cid = t.getAttribute("data-ps-check");
        if (t.checked) S.checked[cid] = 1; else delete S.checked[cid];
        render();
        return;
      }
    };
    container.addEventListener("click", onClick);
    container.addEventListener("change", onChange);
    S.handler = function (e) { if (e.type === "click") onClick(e); else onChange(e); };
    // 以單一 handler 重新綁定，方便移除
    container.removeEventListener("click", onClick);
    container.removeEventListener("change", onChange);
    container.addEventListener("click", S.handler);
    container.addEventListener("change", S.handler);
    S.boundContainer = container;

    // 子分頁按鈕位於頁面上方的 #subnav，於此以事件委派切換類別／設定
    var nav = getSubnav();
    if (nav) {
      if (S.navHandler) { try { nav.removeEventListener("click", S.navHandler); } catch (e) {} }
      S.navHandler = function (e) {
        var t = e.target;
        var tabBtn = (t && t.closest) ? t.closest("[data-ps-tab]") : null;
        if (!tabBtn) return;
        S.tab = tabBtn.getAttribute("data-ps-tab") || BASE_CAT;
        S.filterNature = "";
        S.checked = {};
        render();
      };
      nav.addEventListener("click", S.navHandler);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 車位 CRUD                                                          */
  /* ------------------------------------------------------------------ */

  function residentOptions() {
    return S.residents.map(function (r) { return '<option value="' + esc(r.label) + '"></option>'; }).join("");
  }

  function feeOptions(current) {
    var cur = toStr(current) || NONE_FEE;
    var list = S.feeCats.slice();
    if (list.indexOf(cur) === -1) list.push(cur);
    return list.map(function (f) {
      return '<option value="' + esc(f) + '"' + (f === cur ? " selected" : "") + ">" + esc(f) + "</option>";
    }).join("");
  }

  function natureOptions(current) {
    var cur = natureOf({ nature: current });
    var list = natures().slice();
    if (list.indexOf(cur) === -1) list.push(cur);
    return list.map(function (n) {
      return '<option value="' + esc(n) + '"' + (n === cur ? " selected" : "") + ">" + esc(n) + "</option>";
    }).join("");
  }

  /* 車輛品牌／類型選單：第一項為「未設定」；若資料中已有非預設選項的值，額外補進清單 */
  function vehicleBrandOptions(current) {
    var cur = toStr(current);
    var list = DEFAULT_VEHICLE_BRANDS.slice();
    if (cur && list.indexOf(cur) === -1) list.push(cur);
    return '<option value=""' + (cur ? "" : " selected") + ">未設定</option>" + list.map(function (b) {
      return '<option value="' + esc(b) + '"' + (b === cur ? " selected" : "") + ">" + esc(b) + "</option>";
    }).join("");
  }

  function vehicleTypeOptions(current) {
    var cur = toStr(current);
    var list = DEFAULT_VEHICLE_TYPES.slice();
    if (cur && list.indexOf(cur) === -1) list.push(cur);
    return '<option value=""' + (cur ? "" : " selected") + ">未設定</option>" + list.map(function (t) {
      return '<option value="' + esc(t) + '"' + (t === cur ? " selected" : "") + ">" + esc(t) + "</option>";
    }).join("");
  }

  /* 「車輛管理」彈窗：彙整所有車位已登記的車輛資訊（車牌號碼、車輛品牌、車輛類型） */
  function openVehicleManagerModal() {
    var list = S.spaces.filter(function (s) {
      return toStr(s.plate) || toStr(s.vehicleBrand) || toStr(s.vehicleType);
    }).sort(function (a, b) {
      var ca = toStr(a.category) || BASE_CAT, cb = toStr(b.category) || BASE_CAT;
      if (ca !== cb) return ca < cb ? -1 : 1;
      return toStr(a.spaceNo).localeCompare(toStr(b.spaceNo), "zh-Hant");
    });

    var dash = '<span style="color:#9ca3af;">—</span>';
    var bodyRows = list.map(function (s) {
      var bound = S.financeSpaceUsers[s.id];
      var userLabel = toStr(s.userName) || toStr(s.ownerName) || (bound && bound.label) || "";
      var userTagClass = s.userType === "renter" ? "renter" : "owner";
      var userTagText = s.userType === "renter" ? "承租人" : "區權人";
      return "<tr>" +
        "<td>" + (toStr(s.plate) ? esc(s.plate) : dash) + "</td>" +
        "<td>" + (toStr(s.vehicleBrand) ? esc(s.vehicleBrand) : dash) + "</td>" +
        "<td>" + (toStr(s.vehicleType) ? esc(s.vehicleType) : dash) + "</td>" +
        "<td>" + esc(toStr(s.category) || BASE_CAT) + "</td>" +
        "<td>" + (toStr(s.area) ? esc(s.area) : dash) + "</td>" +
        "<td>" + esc(toStr(s.spaceNo) || "—") + "</td>" +
        "<td>" + esc(natureOf(s)) + "</td>" +
        "<td>" + (userLabel ? '<span class="ps-tag ' + userTagClass + '">' + esc(userTagText) + "</span> " + esc(userLabel) : '<span style="color:#9ca3af;">未設定</span>') + "</td>" +
        "<td>" + esc(tsToDateStr(s.updatedAt) || "—") + "</td>" +
        "</tr>";
    }).join("");

    var html = '' +
      '<div class="ps-modal-wrap">' +
      '<div class="ps-modal-bd" data-ps-close="1"></div>' +
      '<div class="ps-modal" role="dialog" aria-modal="true" style="max-width:1080px;width:min(1080px,94vw);">' +
      "<h3>車輛管理</h3>" +
      '<div class="ps-hint">彙整所有車位已登記的車輛資訊（車牌號碼、車輛品牌、車輛類型）。共 ' + list.length + " 筆。</div>" +
      (list.length
        ? '<div class="ps-table-wrap" style="max-height:60vh;overflow:auto;"><table class="ps-table"><thead><tr>' +
          "<th>車牌號碼</th><th>車輛品牌</th><th>車輛類型</th><th>車位類別</th><th>區域</th><th>車位編號</th><th>性質</th><th>使用人／區權人</th><th>更新日期</th>" +
          "</tr></thead><tbody>" + bodyRows + "</tbody></table></div>"
        : '<div class="ps-empty">目前尚無車輛資訊，請於「＋ 新增車位」或「編輯」時填寫車牌號碼與車輛資訊。</div>') +
      '<div class="ps-modal-ft">' +
      '<button class="btn btn-sm" type="button" data-ps-close="1">關閉</button>' +
      "</div>" +
      "</div></div>";

    var wrap = document.createElement("div");
    wrap.innerHTML = html;
    var root = wrap.firstElementChild;
    document.body.appendChild(root);
    root.addEventListener("click", function (e) {
      if (e.target && e.target.closest && e.target.closest("[data-ps-close]")) {
        try { if (root.parentNode) root.parentNode.removeChild(root); } catch (err) {}
      }
    });
  }

  function openSpaceModal(space, defaultCat) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    var editing = Boolean(space && space.id);
    var cats = categories();
    var cat = editing ? toStr(space.category) || BASE_CAT : (defaultCat || BASE_CAT);
    var v = editing ? space : {};
    var catOpts = cats.map(function (c) {
      return '<option value="' + esc(c) + '"' + (c === cat ? " selected" : "") + ">" + esc(c) + "</option>";
    }).join("");

    var html = '' +
      '<div class="ps-modal-wrap">' +
      '<div class="ps-modal-bd" data-ps-close="1"></div>' +
      '<div class="ps-modal" role="dialog" aria-modal="true">' +
      "<h3>" + (editing ? "編輯車位" : "新增車位") + "</h3>" +
      '<div class="ps-form">' +
      '<div><label>車位類別</label><select id="psF_cat">' + catOpts + "</select></div>" +
      '<div><label>區域</label><input id="psF_area" value="' + esc(toStr(v.area)) + '" placeholder="例如：平面、1F、B2" /></div>' +
      '<div><label>車位編號 *</label><input id="psF_spaceNo" value="' + esc(toStr(v.spaceNo)) + '" placeholder="例如：B1-01" /></div>' +
      '<div><label>車牌號碼</label><input id="psF_plate" value="' + esc(toStr(v.plate)) + '" placeholder="例如：ABC-1234（可留空）" /></div>' +
      '<div><label>車輛品牌</label><select id="psF_vehicleBrand">' + vehicleBrandOptions(v.vehicleBrand) + "</select></div>" +
      '<div><label>車輛類型</label><select id="psF_vehicleType">' + vehicleTypeOptions(v.vehicleType) + "</select></div>" +
      '<div><label>性質</label><select id="psF_nature">' + natureOptions(v.nature) + "</select></div>" +
      '<div><label>使用人類型</label><select id="psF_userType">' +
        '<option value="owner"' + (v.userType === "renter" ? "" : " selected") + ">區權人</option>" +
        '<option value="renter"' + (v.userType === "renter" ? " selected" : "") + ">承租人</option>" +
      "</select></div>" +
      '<div><label>使用人</label><input id="psF_userName" list="psResidents" value="' + esc(toStr(v.userName)) + '" placeholder="戶號 姓名（可選住戶造冊）" /></div>' +
      '<div><label>區權人</label><input id="psF_ownerName" list="psResidents" value="' + esc(toStr(v.ownerName)) + '" placeholder="戶號 姓名（可選住戶造冊）" /></div>' +
      '<div><label>對應財報費用名目</label><select id="psF_feeCategory">' + feeOptions(v.feeCategory) + "</select></div>" +
      '<div><label>序號</label><input id="psF_seqNo" value="' + esc(toStr(v.seqNo)) + '" placeholder="留空自動排序" /></div>' +
      '<div><label>起用日</label><input type="date" id="psF_startDate" value="' + esc(toStr(v.startDate)) + '" /></div>' +
      '<div><label>到期日（可留空）</label><input type="date" id="psF_endDate" value="' + esc(toStr(v.endDate)) + '" /></div>' +
      '<div class="full"><label>備註</label><input id="psF_note" value="' + esc(toStr(v.note)) + '" placeholder="例如：含充電樁" /></div>' +
      "</div>" +
      '<datalist id="psResidents">' + residentOptions() + "</datalist>" +
      '<div class="ps-modal-ft">' +
      '<button class="btn btn-sm" type="button" data-ps-close="1">取消</button>' +
      '<button class="btn btn-primary btn-sm" type="button" id="psF_save">儲存</button>' +
      "</div>" +
      "</div></div>";

    var wrap = document.createElement("div");
    wrap.innerHTML = html;
    var root = wrap.firstElementChild;
    document.body.appendChild(root);

    var close = function () {
      try { if (root && root.parentNode) root.parentNode.removeChild(root); } catch (e) {}
    };
    root.addEventListener("click", function (e) {
      if (e.target && e.target.closest && e.target.closest("[data-ps-close]")) close();
    });
    var saveBtn = root.querySelector("#psF_save");
    if (saveBtn) saveBtn.addEventListener("click", async function () {
      var get = function (id) { var el = root.querySelector(id); return el ? String(el.value || "") : ""; };
      var spaceNo = toStr(get("#psF_spaceNo"));
      if (!spaceNo) { toast("請填寫車位編號", true); return; }
      var catSel = toStr(get("#psF_cat")) || BASE_CAT;
      var userName = toStr(get("#psF_userName"));
      var ownerName = toStr(get("#psF_ownerName"));
      var userUid = (S.residents.find(function (r) { return r.label === userName; }) || {}).id || "";
      var ownerUid = (S.residents.find(function (r) { return r.label === ownerName; }) || {}).id || "";
      var fee = toStr(get("#psF_feeCategory"));
      if (fee === NONE_FEE) fee = "";
      var payload = {
        category: catSel,
        spaceNo: spaceNo,
        plate: toStr(get("#psF_plate")),
        vehicleBrand: toStr(get("#psF_vehicleBrand")),
        vehicleType: toStr(get("#psF_vehicleType")),
        area: toStr(get("#psF_area")),
        seqNo: toStr(get("#psF_seqNo")),
        nature: toStr(get("#psF_nature")) || "一般",
        userType: get("#psF_userType") === "renter" ? "renter" : "owner",
        userName: userName,
        userUid: userUid,
        ownerName: ownerName,
        ownerUid: ownerUid,
        feeCategory: fee,
        startDate: toStr(get("#psF_startDate")),
        endDate: toStr(get("#psF_endDate")),
        note: toStr(get("#psF_note")),
        updatedAt: serverTs(),
      };
      saveBtn.disabled = true;
      try {
        if (editing) {
          await spaceDoc(space.id).set(payload, { merge: true });
        } else {
          payload.createdAt = serverTs();
          payload.createdBy = { uid: S.uid, name: S.userName };
          await spaceDoc().set(payload);
        }
        toast(editing ? "已更新車位" : "已新增車位");
        close();
      } catch (err) {
        saveBtn.disabled = false;
        toast("儲存失敗，請稍後再試", true);
      }
    });
  }

  function resolveResident(label) {
    var s = toStr(label);
    if (!s) return { uid: "", label: "" };
    var hit = S.residents.find(function (r) {
      return r.label === s || r.name === s || r.id === s;
    });
    if (hit) return { uid: hit.id, label: hit.label };
    return { uid: "", label: s };
  }

  var IMPORT_COLS = [
    { key: "seqNo", aliases: ["序號", "序号", "排序", "排序號"] },
    { key: "spaceNo", aliases: ["車位編號", "车位编号", "車位", "編號"] },
    { key: "area", aliases: ["區域", "區", "樓層", "樓層區域", "位置"] },
    { key: "nature", aliases: ["性質", "车位性质", "車位性質", "車位類型"] },
    { key: "userName", aliases: ["使用人", "使用者", "承租人", "住戶", "住戶姓名"] },
    { key: "ownerName", aliases: ["區權人", "所有权人", "所有權人", "屋主", "車主"] },
    { key: "startDate", aliases: ["起用日", "開始日", "起始日", "起租日"] },
    { key: "endDate", aliases: ["到期日", "結束日", "迄日", "終止日"] },
    { key: "feeCategory", aliases: ["費用名目", "費用", "對應財報費用名目"] },
    { key: "note", aliases: ["備註", "说明", "說明"] },
  ];

  function normDateStr(v) {
    var t = toStr(v).trim();
    if (!t) return "";
    var m = t.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) return m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2);
    m = t.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    return t;
  }

  function sanitizeHeaderCell(v) {
    return toStr(v).replace(/[\s\u3000]/g, "").replace(/[＊*]/g, "");
  }

  function parseImportGrid(grid, cat) {
    if (!Array.isArray(grid) || !grid.length) return [];
    var header = (grid[0] || []).map(sanitizeHeaderCell);
    var idx = {};
    IMPORT_COLS.forEach(function (col) {
      var found = -1;
      for (var i = 0; i < header.length; i++) {
        if (col.aliases.indexOf(header[i]) !== -1) { found = i; break; }
      }
      idx[col.key] = found;
    });
    var hasHeader = idx.spaceNo !== -1;
    if (!hasHeader) { IMPORT_COLS.forEach(function (col, i) { idx[col.key] = i; }); }
    var startRow = hasHeader ? 1 : 0;
    var out = [];
    for (var r = startRow; r < grid.length; r++) {
      var row = grid[r] || [];
      var pick = function (key) {
        var i = idx[key];
        return (i >= 0 && i < row.length) ? toStr(row[i]) : "";
      };
      var spaceNo = pick("spaceNo");
      if (!spaceNo) continue;
      var user = resolveResident(pick("userName"));
      var owner = resolveResident(pick("ownerName"));
      out.push({
        category: cat,
        spaceNo: spaceNo,
        area: pick("area"),
        seqNo: pick("seqNo"),
        nature: pick("nature") || "一般",
        userType: "owner",
        userName: user.label,
        userUid: user.uid,
        ownerName: owner.label,
        ownerUid: owner.uid,
        feeCategory: pick("feeCategory"),
        startDate: normDateStr(pick("startDate")),
        endDate: normDateStr(pick("endDate")),
        note: pick("note"),
      });
    }
    return out;
  }

  function downloadImportTemplate(cat) {
    if (!window.XLSX) { toast("Excel 套件尚未載入，請稍後再試", true); return; }
    var header = ["序號", "車位編號", "區域", "性質", "使用人", "區權人", "起用日", "到期日", "費用名目", "備註"];
    var sample = [
      ["1", "A-01", "B1", "一般", "1F-1 王小明", "1F-1 王小明", "2024-01-01", "", "管理費", ""],
      ["2", "B1-02", "B2", "殘障", "", "2F-3 陳大同", "2024-03-01", "", "管理費", ""],
      ["3", "M-01", "平面", "一般", "3F-2 林小華", "3F-2 林小華", "", "", "", "機車位"],
    ];
    var ws = window.XLSX.utils.aoa_to_sheet([header].concat(sample));
    ws["!cols"] = header.map(function (h) { return { wch: Math.max(10, h.length * 2 + 2) }; });
    var wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, "車位匯入範本");
    var cname = toStr(S.communityName).replace(/[\\/:*?"<>|]/g, "_").trim();
    var prefix = cname ? cname + "_" : "";
    window.XLSX.writeFile(wb, prefix + "車位匯入範本" + (cat ? "_" + cat : "") + ".xlsx");
  }

  function openImportModal(defaultCat) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    var cat = toStr(defaultCat) || BASE_CAT;
    var html = '' +
      '<div class="ps-modal-wrap">' +
      '<div class="ps-modal-bd" data-ps-close="1"></div>' +
      '<div class="ps-modal" role="dialog" aria-modal="true" style="max-width:760px;">' +
      "<h3>批次匯入車位（" + esc(cat) + "）</h3>" +
      '<div class="ps-hint" style="margin:0 0 12px;">支援 Excel（.xlsx／.xls）與 CSV。可先下載範本，填好後上傳。欄位：序號、車位編號、區域、性質、使用人、區權人、起用日、到期日、費用名目、備註。使用人／區權人填「戶號 姓名」會自動連結住戶造冊。</div>' +
      '<div class="ps-inline" style="gap:8px;margin-bottom:12px;flex-wrap:wrap;">' +
      '<button class="btn btn-sm" type="button" id="psImp_tpl">↓ 下載匯入範本</button>' +
      '<button class="btn btn-sm" type="button" id="psImp_pick">⇪ 選擇檔案</button>' +
      '<input type="file" id="psImp_file" accept=".xlsx,.xls,.csv" hidden />' +
      "</div>" +
      '<div id="psImp_drop" style="border:2px dashed rgba(17,24,39,.22);border-radius:14px;padding:24px;text-align:center;color:#6b7280;font-weight:800;cursor:pointer;">點擊此處或拖曳 Excel／CSV 檔案</div>' +
      '<div id="psImp_preview" style="margin-top:12px;"></div>' +
      '<div class="ps-modal-ft">' +
      '<button class="btn btn-sm" type="button" data-ps-close="1">取消</button>' +
      '<button class="btn btn-primary btn-sm" type="button" id="psImp_save" disabled>開始匯入</button>' +
      "</div>" +
      "</div></div>";

    var wrap = document.createElement("div");
    wrap.innerHTML = html;
    var root = wrap.firstElementChild;
    document.body.appendChild(root);

    var pending = [];
    var close = function () {
      try { if (root && root.parentNode) root.parentNode.removeChild(root); } catch (e) {}
    };
    root.addEventListener("click", function (e) {
      if (e.target && e.target.closest && e.target.closest("[data-ps-close]")) close();
    });

    var fileInput = root.querySelector("#psImp_file");
    var drop = root.querySelector("#psImp_drop");
    var preview = root.querySelector("#psImp_preview");
    var saveBtn = root.querySelector("#psImp_save");
    var tplBtn = root.querySelector("#psImp_tpl");
    var pickBtn = root.querySelector("#psImp_pick");

    if (tplBtn) tplBtn.addEventListener("click", function () { downloadImportTemplate(cat); });

    var renderPreview = function () {
      if (!preview) return;
      if (!pending.length) { preview.innerHTML = ""; return; }
      var rows = pending.slice(0, 30).map(function (r, i) {
        var period = [r.startDate, r.endDate].filter(Boolean).join(" ~ ") || "—";
        return "<tr><td>" + esc(toStr(r.seqNo) || String(i + 1)) + "</td><td>" + esc(r.spaceNo) + "</td><td>" + esc(r.area || "") + "</td><td>" + esc(r.nature) + "</td>" +
          "<td>" + esc(r.userName || "") + "</td><td>" + esc(r.ownerName || "") + "</td>" +
          "<td>" + esc(period) + "</td><td>" + esc(r.feeCategory || "") + "</td></tr>";
      }).join("");
      preview.innerHTML =
        '<div class="ps-hint" style="margin:0 0 8px;">解析完成，共 ' + pending.length + " 筆有效資料，將匯入至「" + esc(cat) + "」。</div>" +
        '<div class="ps-table-wrap" style="max-height:280px;"><table class="ps-table"><thead><tr>' +
        "<th>序號</th><th>車位編號</th><th>區域</th><th>性質</th><th>使用人</th><th>區權人</th><th>使用期間</th><th>費用名目</th>" +
        "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
        (pending.length > 30 ? '<div class="ps-hint" style="margin-top:8px;">僅顯示前 30 筆，其餘 ' + (pending.length - 30) + " 筆將一併匯入。</div>" : "");
    };

    var handleFile = async function (file) {
      if (!window.XLSX) { toast("Excel 套件尚未載入，請稍後再試", true); return; }
      pending = [];
      if (saveBtn) saveBtn.disabled = true;
      if (preview) preview.innerHTML = "";
      try {
        var name = String(file.name || "").toLowerCase();
        var wb;
        if (name.endsWith(".csv")) {
          var text = await file.text();
          wb = window.XLSX.read(text, { type: "string" });
        } else if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
          var buf = await file.arrayBuffer();
          wb = window.XLSX.read(buf, { type: "array", cellDates: true });
        } else {
          toast("不支援的檔案格式，請使用 .xlsx / .xls / .csv", true);
          return;
        }
        var ws = wb.Sheets[wb.SheetNames[0]];
        var grid = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, dateNF: "yyyy-mm-dd", blankrows: false });
        pending = parseImportGrid(grid, cat);
        renderPreview();
        if (saveBtn) saveBtn.disabled = pending.length === 0;
        if (!pending.length) toast("未解析到有效資料，請確認檔案內容", true);
      } catch (e) {
        toast("讀取檔案失敗，請確認格式", true);
      }
    };

    if (pickBtn && fileInput) pickBtn.addEventListener("click", function () { fileInput.click(); });
    if (drop && fileInput) {
      drop.addEventListener("click", function () { fileInput.click(); });
      drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.style.borderColor = "#2563eb"; drop.style.background = "rgba(37,99,235,.06)"; });
      drop.addEventListener("dragleave", function () { drop.style.borderColor = ""; drop.style.background = ""; });
      drop.addEventListener("drop", function (e) {
        e.preventDefault();
        drop.style.borderColor = ""; drop.style.background = "";
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) handleFile(f);
      });
    }
    if (fileInput) fileInput.addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) handleFile(f);
    });

    if (saveBtn) saveBtn.addEventListener("click", async function () {
      if (!pending.length) return;
      saveBtn.disabled = true;
      try {
        var col = spaceCol();
        for (var i = 0; i < pending.length; i += 400) {
          var batch = S.db.batch();
          pending.slice(i, i + 400).forEach(function (it) {
            var data = Object.assign({}, it, {
              createdAt: serverTs(),
              createdBy: { uid: S.uid, name: S.userName },
              updatedAt: serverTs(),
            });
            batch.set(col.doc(), data);
          });
          await batch.commit();
        }
        toast("已匯入 " + pending.length + " 筆車位");
        close();
      } catch (e) {
        saveBtn.disabled = false;
        toast("匯入失敗，請稍後再試", true);
      }
    });
  }

  async function removeSpace(id) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    if (!window.confirm("確定刪除此車位？此動作無法復原。")) return;
    try {
      await spaceDoc(id).delete();
      toast("已刪除車位");
    } catch (e) { toast("刪除失敗", true); }
  }

  /** 批次刪除選取的車位（Firestore 每批上限 500，分段送出） */
  async function removeSpaces(ids) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    var list = (ids || []).filter(Boolean);
    if (!list.length) { toast("請先選取車位", true); return; }
    if (!window.confirm("確定刪除選取的 " + list.length + " 個車位？此動作無法復原。")) return;
    try {
      for (var i = 0; i < list.length; i += 400) {
        var batch = S.db.batch();
        list.slice(i, i + 400).forEach(function (id) { batch.delete(spaceDoc(id)); });
        await batch.commit();
      }
      S.checked = {};
      toast("已刪除 " + list.length + " 個車位");
    } catch (e) { toast("刪除失敗", true); }
  }

  async function syncToGreenParking(space) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    if (!space) return;
    try {
      var ref = S.db.collection("communities").doc(S.cid).collection("parking_spots");
      var payload = {
        label: toStr(space.spaceNo) || toStr(space.seqNo) || "(未命名車位)",
        type: mapGreenType(toStr(space.category), natureOf(space)),
        note: toStr(space.note),
        ownerName: toStr(space.ownerName || space.userName),
        ownerHouseNo: toStr(space.ownerName || space.userName),
        source: "parking-space",
        sourceId: space.id,
        enabled: true,
        updatedAt: serverTs(),
      };
      if (toStr(space.parkingSpotId)) {
        await ref.doc(toStr(space.parkingSpotId)).set(payload, { merge: true });
      } else {
        payload.createdAt = serverTs();
        var dref = ref.doc();
        await dref.set(payload);
        await spaceDoc(space.id).set({ parkingSpotId: dref.id, updatedAt: serverTs() }, { merge: true });
      }
      toast("已同步至綠色停車");
    } catch (e) {
      toast("同步失敗，請稍後再試", true);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 設定操作                                                            */
  /* ------------------------------------------------------------------ */

  async function addCategory() {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    var input = document.getElementById("psNewCat");
    var name = toStr(input && input.value);
    if (!name) { toast("請輸入類別名稱", true); return; }
    if (name === BASE_CAT || categories().indexOf(name) !== -1) { toast("類別名稱已存在", true); return; }
    var cats = cfgList("categories").map(toStr).filter(Boolean);
    cats.push(name);
    try {
      await saveConfig({ categories: cats });
      toast("已新增車位類別");
    } catch (e) { toast("儲存失敗", true); }
  }

  async function renameCategory(oldName) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    var next = window.prompt("輸入新的類別名稱：", oldName);
    if (next == null) return;
    next = toStr(next);
    if (!next) { toast("名稱不可為空", true); return; }
    if (next === BASE_CAT || (next !== oldName && categories().indexOf(next) !== -1)) { toast("類別名稱已存在", true); return; }
    var cats = cfgList("categories").map(toStr).filter(Boolean).map(function (c) { return c === oldName ? next : c; });
    try {
      await saveConfig({ categories: cats });
      // 一併更新該類別既有車位
      var affected = S.spaces.filter(function (s) { return toStr(s.category) === oldName; });
      await Promise.all(affected.map(function (s) {
        return spaceDoc(s.id).set({ category: next, updatedAt: serverTs() }, { merge: true });
      }));
      if (S.tab === oldName) S.tab = next;
      toast("已更新類別名稱");
    } catch (e) { toast("儲存失敗", true); }
  }

  async function removeCategory(name) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    if (name === BASE_CAT) { toast("固定類別不可刪除", true); return; }
    var count = spacesOf(name).length;
    if (!window.confirm("確定刪除類別「" + name + "」？" + (count ? "其下 " + count + " 筆車位也會一併刪除。" : ""))) return;
    var cats = cfgList("categories").map(toStr).filter(function (c) { return c && c !== name; });
    try {
      await saveConfig({ categories: cats });
      var affected = S.spaces.filter(function (s) { return toStr(s.category) === name; });
      await Promise.all(affected.map(function (s) { return spaceDoc(s.id).delete(); }));
      if (S.tab === name) S.tab = BASE_CAT;
      toast("已刪除類別");
    } catch (e) { toast("刪除失敗", true); }
  }

  async function addNature() {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    var input = document.getElementById("psNewNat");
    var name = toStr(input && input.value);
    if (!name) { toast("請輸入性質名稱", true); return; }
    var list = natures();
    if (list.indexOf(name) !== -1) { toast("性質已存在", true); return; }
    list.push(name);
    try {
      await saveConfig({ natures: list });
      toast("已新增性質");
    } catch (e) { toast("儲存失敗", true); }
  }

  async function removeNature(name) {
    if (!S.canWrite) { toast("您沒有修改權限", true); return; }
    var list = natures().filter(function (n) { return n !== name; });
    try {
      await saveConfig({ natures: list });
      toast("已移除性質");
    } catch (e) { toast("儲存失敗", true); }
  }

  /* ------------------------------------------------------------------ */
  /* 對外介面                                                            */
  /* ------------------------------------------------------------------ */

  function renderAdminPage(container, ctx) {
    cleanup();
    ensureStyles();
    var db = getDb();
    if (!db) {
      container.innerHTML = '<section class="card"><div class="card-bd"><div class="tag red">Firestore 尚未初始化，請重新整理頁面</div></div></section>';
      return;
    }
    var cid = toStr(ctx && ctx.communityId);
    if (!cid) {
      container.innerHTML = '<section class="card"><div class="card-bd"><div class="tag yellow">請先選擇社區</div></div></section>';
      return;
    }
    S.db = db;
    S.cid = cid;
    S.communityName = toStr(ctx && ctx.communityName);
    S.role = toStr(ctx && ctx.role) || "viewer";
    S.uid = toStr(ctx && ctx.uid);
    S.userName = toStr(ctx && ctx.name);
    S.canWrite = S.role === "admin" || S.role === "manager" || S.role === "finance";
    S.container = container;
    S.tab = BASE_CAT;
    S.filterNature = "";
    S.spaces = [];
    S.config = null;
    S.residents = [];
    S.feeCats = [NONE_FEE];
    S.financeSpaceUsers = {};
    S.ready = true;
    bindEvents(container);
    container.innerHTML = '<section class="card ps-page"><div class="card-bd"><div class="ps-loading">載入車位資料中…</div></div></section>';
    subscribeSpaces();
    subscribeConfig();
    subscribeResidents();
    subscribeFinanceCfg();
    subscribeFeeExtras();
    render();
  }

  window.NwParkingSpace = {
    UI: { renderAdminPage: renderAdminPage },
    cleanup: cleanup,
  };
})();
