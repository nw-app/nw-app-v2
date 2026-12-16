/*
 * 財報系統模組（finance）
 * 命名空間：window.NwFinance = { Model, UI, Export }
 * 子分頁：總覽 / 收入明細 / 支出明細 / 銀行明細 / 管理費 / 報表匯出 / 收入名單 / 支出名單 / 設定
 * Firestore：
 *   communities/{cid}/financeTx/{id}          財報明細（kind: income | expense）
 *   communities/{cid}/financeBooks/{id}       帳本（活存／定存／現金／其他）
 *   communities/{cid}/financeBank/{id}        帳本存入／提出紀錄（bookId 指向帳本）
 *   communities/{cid}/financeFee/{userId}     住戶每月管理費金額
 *   communities/{cid}/financeBudgets/{年度}   年度預算（科目、金額）
 *   communities/{cid}/financeNotices/{id}     管理費催收通知紀錄（含免登入公開連結所需內容）
 *   communities/{cid}/financeAudit/{id}       稽核紀錄（刪除等留痕動作，含當時快照與原因）
 *   communities/{cid}/financeConfig/config    類別、帳本類型、對象名單與催收通知設定
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* 共用工具                                                            */
  /* ------------------------------------------------------------------ */

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  /** 將名稱拆成兩行（約略對半），用於預設 LOGO 佔位符 */
  function splitTwoLines(name) {
    const s = String(name || "").trim();
    if (!s) return ["", ""];
    if (s.length <= 1) return [s, ""];
    const mid = Math.ceil(s.length / 2);
    return [s.slice(0, mid), s.slice(mid)];
  }

  function todayStr() {
    const d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function nowStamp() {
    const d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }

  function toNum(v, fallback) {
    const n = Number(String(v == null ? "" : v).replace(/[,\s$]/g, ""));
    if (Number.isFinite(n)) return n;
    return typeof fallback === "number" ? fallback : 0;
  }

  function fmtMoney(v) {
    const n = toNum(v, 0);
    return n.toLocaleString("zh-TW", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function genId(prefix) {
    return String(prefix || "fin") + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function sanitizeFilename(name) {
    return String(name == null ? "" : name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim() || "community";
  }

  function toast(msg, isErr) {
    const tEl = document.getElementById("toast");
    if (!tEl) {
      if (isErr) console.warn("[finance]", msg);
      return;
    }
    tEl.textContent = String(msg || "");
    tEl.classList.add("show");
    tEl.style.background = isErr ? "rgba(220,38,38,.95)" : "rgba(17,24,39,.92)";
    tEl.style.color = "#fff";
    tEl.style.zIndex = "999999";
    window.clearTimeout(tEl._finT);
    tEl._finT = window.setTimeout(function () {
      tEl.classList.remove("show");
      tEl.textContent = "";
    }, 2000);
  }

  function getDb() {
    const fb = window.firebase;
    return fb && fb.firestore ? fb.firestore() : null;
  }

  function serverTs() {
    const fb = window.firebase;
    if (fb && fb.firestore && fb.firestore.FieldValue && fb.firestore.FieldValue.serverTimestamp) {
      return fb.firestore.FieldValue.serverTimestamp();
    }
    return Date.now();
  }

  function fmtDateTime(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }

  function tsToStr(ts) {
    if (!ts) return "";
    try {
      if (typeof ts.toDate === "function") return fmtDateTime(ts.toDate());
      if (typeof ts === "number") return fmtDateTime(new Date(ts));
      if (typeof ts === "string") return ts;
    } catch (e) { /* 忽略 */ }
    return "";
  }

  /**
   * 將圖片檔壓縮為 Base64（最大邊 maxEdge、JPEG 品質 quality）。
   * 以 Base64 存入 Firestore，符合「零付費、不使用 Cloud Storage」原則。
   */
  function compressImageFile(file, maxEdge, quality) {
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error("未選擇圖片")); return; }
      if (!/^image\//.test(String(file.type || ""))) { reject(new Error("僅支援圖片檔")); return; }
      const limit = toNum(maxEdge, 1024) || 1024;
      const q = typeof quality === "number" ? quality : 0.72;
      const reader = new FileReader();
      reader.onerror = function () { reject(new Error("讀取失敗")); };
      reader.onload = function () {
        const img = new Image();
        img.onerror = function () { reject(new Error("圖片格式不支援")); };
        img.onload = function () {
          try {
            const sw = img.naturalWidth || img.width;
            const sh = img.naturalHeight || img.height;
            let w = sw;
            let h = sh;
            if (sw > limit || sh > limit) {
              const s = Math.min(limit / sw, limit / sh);
              w = Math.max(1, Math.round(sw * s));
              h = Math.max(1, Math.round(sh * s));
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) { reject(new Error("無法處理圖片")); return; }
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const out = canvas.toDataURL("image/jpeg", q);
            if (!out) { reject(new Error("編碼失敗")); return; }
            resolve(out);
          } catch (e) {
            reject(e);
          }
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  /** 去除空白與重複的項目 */
  function cleanList(list) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach(function (v) {
      const s = String(v == null ? "" : v).trim();
      if (s && out.indexOf(s) === -1) out.push(s);
    });
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 樣式（僅注入一次，全部以 fin- 前綴避免衝突）                          */
  /* ------------------------------------------------------------------ */

  function ensureStyles() {
    if (document.getElementById("finStyles")) return;
    const st = document.createElement("style");
    st.id = "finStyles";
    const css = [
      ".fin-page .card-bd{gap:14px;}",
      ".fin-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;}",
      /* 收入／支出明細工具列：按鈕等寬、靠左對齊，順序為「＋新增、篩選、更多操作、列印、清除」 */
      ".fin-toolbar-tx{flex-wrap:wrap;align-items:center;gap:10px;}",
      ".fin-toolbar-tx .fin-tb-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:flex-start;margin-left:0;}",
      ".fin-toolbar-tx .fin-tb-actions > .btn,",
      ".fin-toolbar-tx .fin-tb-actions > details{flex:0 0 auto;width:132px;white-space:nowrap;}",
      ".fin-toolbar-tx .fin-tb-actions > .btn,",
      ".fin-toolbar-tx .fin-tb-actions > details > summary{justify-content:center;text-align:center;}",
      ".fin-toolbar-tx .fin-tb-actions > details > summary{width:100%;box-sizing:border-box;}",
      /* 批次刪除：全選控制項與選取筆數 */
      ".fin-toolbar-tx .fin-sel-all{display:inline-flex;align-items:center;gap:6px;padding:10px 12px;border-radius:12px;border:1px solid rgba(17,24,39,.12);background:#fff;font-size:calc(13px * var(--fs, 1));font-weight:800;color:#374151;cursor:pointer;white-space:nowrap;}",
      ".fin-toolbar-tx .fin-sel-all input{width:18px;height:18px;cursor:pointer;}",
      /* 篩選：以下拉面板一次呈現所有篩選欄位 */
      ".fin-filter{position:relative;display:inline-flex;}",
      ".fin-filter > summary{list-style:none;}",
      ".fin-filter > summary::-webkit-details-marker{display:none;}",
      ".fin-filter > summary::marker{content:'';}",
      ".fin-filter-btn::after{content:'▾';margin-left:6px;font-size:.85em;}",
      ".fin-filter[open] .fin-filter-btn{background:#f3f4f6;}",
      ".fin-filter-btn.is-active{border-color:rgba(37,99,235,.45);color:#1d4ed8;background:rgba(37,99,235,.08);}",
      ".fin-filter-panel{position:absolute;top:calc(100% + 6px);left:0;z-index:30;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;width:min(680px,90vw);padding:14px;border-radius:14px;border:1px solid rgba(17,24,39,.12);background:#fff;box-shadow:0 20px 48px rgba(17,24,39,.20);}",
      /* 工具列下拉式按鈕（更多操作）：把次要功能收合，降低複雜度並避免超出視窗寬度 */
      ".fin-menu{position:relative;display:inline-flex;}",
      ".fin-menu > summary{list-style:none;}",
      ".fin-menu > summary::-webkit-details-marker{display:none;}",
      ".fin-menu > summary::marker{content:'';}",
      ".fin-menu-btn::after{content:'▾';margin-left:6px;font-size:.85em;}",
      ".fin-menu[open] .fin-menu-btn{background:#f3f4f6;}",
      ".fin-menu-list{position:absolute;top:calc(100% + 6px);right:0;z-index:30;display:flex;flex-direction:column;min-width:170px;padding:6px;border-radius:12px;border:1px solid rgba(17,24,39,.12);background:#fff;box-shadow:0 16px 40px rgba(17,24,39,.18);}",
      ".fin-menu-item{display:flex;align-items:center;width:100%;padding:10px 12px;border:0;background:transparent;border-radius:8px;font-size:calc(13px * var(--fs, 1));font-weight:800;color:#374151;text-align:left;cursor:pointer;white-space:nowrap;}",
      ".fin-menu-item:hover{background:#f3f4f6;}",
      ".fin-toolbar .field{margin:0;min-width:120px;}",
      ".fin-toolbar .field > label{font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;}",
      ".fin-toolbar input,.fin-toolbar select{padding:10px 12px;border-radius:12px;border:1px solid rgba(17,24,39,.12);font-weight:700;width:100%;}",
      ".fin-filter-panel .field{min-width:0;flex:none;}",
      ".fin-filter-panel .field[style]{flex:none;}",
      ".fin-stat-grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));}",
      /* 讓兩組統計區塊並排成同一行，且各區塊內 4 張卡片排成單列（整體呈現一行） */
      ".fin-stat-row{display:grid;grid-template-columns:1fr 1fr;gap:10px;}",
      ".fin-stat-row > .fin-stat-grid{grid-template-columns:repeat(4,minmax(0,1fr));min-width:0;}",
      /* 區塊內卡片一致大小；數值過長時自動縮小字級，維持單行顯示 */
      ".fin-stat-row .fin-stat{min-width:0;container-type:inline-size;}",
      ".fin-stat-row .fin-stat .v{white-space:nowrap;font-size:calc(15px * var(--fs, 1));}",
      ".fin-stat-row .fin-stat .v{font-size:clamp(11px,14cqi,calc(20px * var(--fs, 1)));}",
      ".fin-stat{padding:12px 14px;border-radius:16px;background:#fff;border:1px solid rgba(17,24,39,.10);box-shadow:0 8px 22px rgba(17,24,39,.05);}",
      ".fin-stat .k{font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;}",
      ".fin-stat .v{margin-top:4px;font-size:calc(20px * var(--fs, 1));font-weight:900;letter-spacing:.3px;}",
      ".fin-stat-grid.fin-stat-nowrap{display:flex;flex-wrap:nowrap;}",
      ".fin-stat-grid.fin-stat-nowrap > .fin-stat{flex:1 1 0;min-width:0;container-type:inline-size;}",
      ".fin-stat-grid.fin-stat-nowrap > .fin-stat .k{white-space:nowrap;}",
      ".fin-stat-grid.fin-stat-nowrap > .fin-stat .v{white-space:nowrap;font-size:clamp(11px,14cqi,calc(20px * var(--fs, 1)));}",
      ".fin-table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:14px;border:1px solid rgba(17,24,39,.10);background:#fff;}",
      /* 卡片化清單改由外層 frame-bd 捲動，避免本容器自成捲動容器而使表頭 sticky 失效 */
      ".fin-table-wrap.fin-cards{overflow:visible;}",
      /* 財報全螢幕：隱藏站台頁首（header）與頁尾（footer），保留「頁中上」標題列與子分頁列，內容填滿剩餘空間 */
      ".fin-fs-btn{width:38px;height:38px;padding:0;display:inline-flex;align-items:center;justify-content:center;border-radius:12px;border:1px solid rgba(17,24,39,.12);background:#fff;color:#374151;cursor:pointer;transition:background 120ms ease;}",
      ".fin-fs-btn:hover{background:#f3f4f6;}",
      ".fin-fs-btn svg{width:20px;height:20px;}",
      ".layout:has(> .frame-bd > #content > .fin-page.fin-fullscreen){grid-template-rows:auto minmax(56px,8vh) minmax(0,1fr);}",
      ".layout:has(> .frame-bd > #content > .fin-page.fin-fullscreen) > .frame-hd,.layout:has(> .frame-bd > #content > .fin-page.fin-fullscreen) > .frame-ft{display:none;}",
      /* 費用面板：統計區塊置於表格上方；表格完整展開、由外層 frame-bd 上下捲動 */
      /* 工具列＋子分頁＋統計區塊：固定於捲動區頂端，不隨內容上下捲動 */
      ".fin-sticky-hd{position:sticky;top:0;z-index:3;background:#fff;display:grid;gap:10px;}",
      /* 費用面板：卡片填滿捲動區，工具列＋統計固定於卡片上方、表格在卡片內自身上下捲動，
         使捲動的內容不會露出區塊（卡片／表格框）之外 */
      ".layout .frame-bd:has(> #content > .fin-page.fin-fit){overflow:hidden;}",
      ".layout .frame-bd:has(> #content > .fin-page.fin-fit) > #content{height:100%;min-height:0;display:flex;flex-direction:column;}",
      ".layout .frame-bd:has(> #content > .fin-page.fin-fit) > #content > .fin-page.fin-fit{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;}",
      ".fin-page.fin-fit > .card-hd{flex:0 0 auto;}",
      ".fin-page.fin-fit > .card-bd{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:14px;}",
      ".fin-page.fin-fit .fin-sticky-hd{position:static;flex:0 0 auto;}",
      ".fin-page.fin-fit .fin-list{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;}",
      ".fin-page.fin-fit .fin-table-wrap.fin-cards{flex:1 1 auto;min-height:0;overflow:auto;}",
      ".fin-page.fin-fit .fin-table th{top:0;}",
      ".fin-table{width:100%;border-collapse:collapse;min-width:640px;}",
      ".fin-table th,.fin-table td{padding:10px 12px;font-size:calc(13px * var(--fs, 1));text-align:left;border-bottom:1px solid rgba(17,24,39,.08);white-space:nowrap;}",
      ".fin-table th{background:#f9fafb;font-weight:900;color:#374151;font-size:calc(12px * var(--fs, 1));position:sticky;top:var(--fin-sticky-offset,0);z-index:2;}",
      ".fin-table tbody tr:last-child td{border-bottom:none;}",
      ".fin-table td.num{text-align:right;font-variant-numeric:tabular-nums;font-weight:800;}",
      ".fin-table .ops{display:flex;gap:6px;flex-wrap:wrap;}",
      ".fin-table .fin-check-col{width:40px;text-align:center;}",
      ".fin-table .fin-check-col input{width:18px;height:18px;cursor:pointer;vertical-align:middle;}",
      /* 費用總覽：點擊金額儲存格直接編輯 */
      ".fin-fee-cell{cursor:pointer;}",
      ".fin-fee-cell:hover{background:rgba(37,99,235,.06);}",
      ".fin-cell-input{flex:1 1 auto;width:100%;min-width:0;padding:4px 6px;border:1.5px solid rgba(37,99,235,.55);border-radius:8px;font-size:calc(13px * var(--fs, 1));font-weight:800;text-align:right;box-sizing:border-box;}",
      ".fin-btn-notice{background:#b45309;border-color:rgba(0,0,0,.08);color:#fff;}",
      ".fin-btn-notice:hover{box-shadow:0 12px 26px rgba(180,83,9,.32);}",
      ".btn-line{background:#06C755;border-color:rgba(0,0,0,0);color:#fff;}",
      ".btn-line:hover{filter:brightness(.96);}",
      ".fin-tag{display:inline-flex;align-items:center;height:22px;padding:0 10px;border-radius:999px;font-size:calc(12px * var(--fs, 1));font-weight:900;}",
      ".fin-empty{padding:26px;text-align:center;color:#6b7280;font-weight:700;}",
      ".fin-cfg-block{border:1px solid rgba(17,24,39,.10);border-radius:16px;background:#fff;padding:12px 14px;display:grid;gap:10px;box-shadow:0 8px 22px rgba(17,24,39,.04);}",
      ".fin-cfg-hd{display:flex;align-items:center;justify-content:space-between;gap:8px;}",
      ".fin-cfg-title{font-size:calc(13px * var(--fs, 1));font-weight:900;color:#374151;}",
      ".fin-chips{display:flex;flex-wrap:wrap;gap:8px;}",
      ".fin-chip{display:inline-flex;align-items:center;gap:6px;min-height:30px;padding:0 6px 0 12px;border-radius:999px;background:#f3f4f6;border:1px solid rgba(17,24,39,.10);font-size:calc(12px * var(--fs, 1));font-weight:800;color:#374151;}",
      ".fin-chip-x{width:20px;height:20px;border:0;padding:0;border-radius:50%;background:rgba(220,38,38,.12);color:#b91c1c;font-size:calc(14px * var(--fs, 1));line-height:1;font-weight:900;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;}",
      ".fin-chip-x:hover{background:rgba(220,38,38,.24);}",
      ".fin-cfg-add{display:flex;gap:8px;align-items:center;}",
      ".fin-cfg-add input{flex:1 1 auto;min-width:0;padding:9px 12px;border-radius:12px;border:1px solid rgba(17,24,39,.12);font-weight:700;}",
      ".fin-hint{font-size:calc(12px * var(--fs, 1));color:#6b7280;font-weight:700;line-height:1.75;}",
      ".fin-table td .ops .btn[disabled]{opacity:.35;pointer-events:none;}",
      "@media (max-width:768px){",
      ".fin-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr));}",
      ".fin-stat-row{grid-template-columns:1fr;}",
      ".fin-stat-row > .fin-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr));}",
      ".fin-toolbar .field{flex:1 1 140px;}",
      ".fin-toolbar-tx{flex-wrap:wrap;}",
      ".fin-toolbar-tx .fin-tb-actions{flex-wrap:wrap;margin-left:0;}",
      ".fin-filter-panel{grid-template-columns:repeat(2,minmax(0,1fr));width:min(520px,92vw);}",
      ".fin-table th,.fin-table td{padding:9px 10px;font-size:calc(12px * var(--fs, 1));}",
      "}",
      /* 行動版：支援卡片化的表格改為「每筆一張卡」呈現，免橫向捲動 */
      "@media (max-width:640px){",
      ".fin-cards{border:0;background:transparent;border-radius:0;overflow:visible;}",
      ".fin-cards .fin-table{display:block;min-width:0;}",
      ".fin-cards .fin-table thead{display:none;}",
      ".fin-cards .fin-table tbody{display:block;}",
      ".fin-cards .fin-table tr{display:block;margin:0 0 10px;padding:4px 12px 8px;border:1px solid rgba(17,24,39,.10);border-radius:14px;background:#fff;box-shadow:0 6px 18px rgba(17,24,39,.05);}",
      ".fin-cards .fin-table td{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;padding:8px 0;border-bottom:1px dashed rgba(17,24,39,.08);white-space:normal;text-align:right;}",
      ".fin-cards .fin-table td:last-child{border-bottom:0;}",
      ".fin-cards .fin-table td::before{content:attr(data-label);flex:0 0 auto;font-size:calc(11px * var(--fs, 1));font-weight:900;color:#6b7280;text-align:left;}",
      ".fin-cards .fin-table td[data-label=\"\"]::before,.fin-cards .fin-table td:not([data-label])::before{content:none;}",
      ".fin-cards .fin-table td.fin-empty{display:block;text-align:center;}",
      ".fin-cards .fin-table td.fin-empty::before{content:none;}",
      ".fin-cards .fin-table td.fin-check-col{justify-content:flex-end;padding-top:10px;padding-bottom:2px;border-bottom:0;}",
      ".fin-cards .fin-table td .ops{justify-content:flex-end;flex-wrap:wrap;}",
      "}",
      ".fin-print{position:absolute;left:-99999px;top:0;width:794px;background:#fff;color:#111827;padding:32px 38px;font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;}",
      ".fin-print .doc-head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #d32f2f;padding-bottom:8px;}",
      ".fin-print .brand{display:flex;gap:10px;align-items:center;}",
      ".fin-print .brand .mark{width:40px;height:40px;border-radius:10px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;line-height:1.1;background:linear-gradient(180deg,#c62828 0%,#d32f2f 45%,#b71c1c 100%);color:#fff;font-weight:900;font-size:11px;}",
      ".fin-print .brand .nm{font-size:15px;font-weight:900;letter-spacing:.5px;line-height:1.25;}",
      ".fin-print .brand .nm small{display:block;font-size:10px;color:#6b7280;font-weight:700;}",
      ".fin-print .doc-meta{text-align:right;font-size:10px;color:#6b7280;line-height:1.7;font-weight:700;}",
      ".fin-print .doc-meta b{color:#b71c1c;font-weight:900;}",
      ".fin-print .title{text-align:center;margin:11px 0 3px;}",
      ".fin-print .title h1{margin:0;font-size:22px;letter-spacing:3px;font-weight:900;}",
      ".fin-print .title .sub{font-size:11px;color:#6b7280;margin-top:5px;font-weight:700;}",
      ".fin-print .kv{display:grid;grid-template-columns:repeat(2,1fr);border:1px solid #d1d5db;margin:10px 0 2px;}",
      ".fin-print .kv .row{display:flex;border-bottom:1px solid #eef1f4;}",
      ".fin-print .kv .row:nth-last-child(-n+2){border-bottom:0;}",
      ".fin-print .kv .k{flex:0 0 84px;background:#f9fafb;padding:5px 9px;font-size:11px;font-weight:900;color:#374151;border-right:1px solid #eef1f4;white-space:nowrap;}",
      ".fin-print .kv .v{flex:1;padding:5px 9px;font-size:11px;font-weight:700;color:#111827;min-width:0;}",
      ".fin-print .sec{margin-top:11px;}",
      ".fin-print .sec>h2{font-size:13px;font-weight:900;margin:0 0 6px;padding-left:10px;position:relative;display:flex;align-items:center;gap:8px;letter-spacing:.5px;}",
      ".fin-print .sec>h2::before{content:'';position:absolute;left:0;top:1px;bottom:1px;width:4px;border-radius:2px;background:#d32f2f;}",
      ".fin-print .sec>h2 .n{color:#6b7280;font-weight:700;font-size:10.5px;margin-left:auto;}",
      ".fin-print .sub-h{font-size:11px;font-weight:900;color:#374151;margin:0 0 5px;padding-left:7px;border-left:3px solid #f0a6a6;}",
      ".fin-print .cols2{display:grid;grid-template-columns:1fr 1fr;gap:12px;}",
      ".fin-print table{width:100%;border-collapse:collapse;font-size:11px;}",
      ".fin-print th,.fin-print td{border:1px solid #d1d5db;padding:4px 7px;text-align:left;vertical-align:middle;}",
      ".fin-print thead th{background:#f3f4f6;font-weight:900;color:#111827;white-space:nowrap;}",
      ".fin-print tbody tr:nth-child(even){background:#fbfcfd;}",
      ".fin-print tfoot td{background:#f9fafb;font-weight:900;}",
      ".fin-print .num{text-align:right;font-variant-numeric:tabular-nums;}",
      ".fin-print .ctr{text-align:center;}",
      ".fin-print .pos{color:#15803d;}",
      ".fin-print .neg{color:#b91c1c;}",
      ".fin-print .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;}",
      ".fin-print .stat{border:1px solid #d1d5db;border-radius:9px;padding:7px 10px;background:linear-gradient(180deg,#fafafa,#fff);border-left:4px solid #d32f2f;}",
      ".fin-print .stat .k{font-size:10px;color:#6b7280;font-weight:900;}",
      ".fin-print .stat .v{font-size:19px;font-weight:900;color:#b71c1c;font-variant-numeric:tabular-nums;line-height:1.25;}",
      ".fin-print .stat .v small{font-size:10px;color:#6b7280;font-weight:800;margin-left:2px;}",
      ".fin-print .stat.income{border-left-color:#15803d;}.fin-print .stat.income .v{color:#15803d;}",
      ".fin-print .stat.expense{border-left-color:#b91c1c;}.fin-print .stat.expense .v{color:#b91c1c;}",
      ".fin-print .doc-head,.fin-print .title,.fin-print .kv,.fin-print .sec,.fin-print .sign{position:relative;z-index:1;}",
      ".fin-print .note{border:1px solid #d1d5db;border-left:4px solid #d32f2f;border-radius:8px;background:#fbfcfd;padding:8px 12px;font-size:11px;line-height:1.8;color:#374151;font-weight:700;min-height:44px;white-space:pre-wrap;}",
      ".fin-print .sign{margin-top:14px;display:grid;grid-template-columns:repeat(6,1fr);gap:8px;}",
      ".fin-print .sign .item{border:1px solid #d1d5db;border-radius:8px;padding:6px 8px 7px;background:#fff;display:flex;flex-direction:column;}",
      ".fin-print .sign .item .k{font-size:10px;font-weight:900;color:#6b7280;letter-spacing:.3px;}",
      ".fin-print .sign .item .by{font-size:9px;font-weight:900;color:#b71c1c;min-height:22px;text-align:center;display:flex;align-items:flex-end;justify-content:center;padding-bottom:2px;}",
      ".fin-print .sign .item .dt{font-size:8.5px;font-weight:700;color:#9ca3af;text-align:right;}",
      ".fin-print .ff-foot{margin-top:10px;display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#6b7280;font-weight:800;border-top:1px solid #e5e7eb;padding-top:6px;}"
    ].join("");
    st.textContent = css;
    document.head.appendChild(st);
    window.__nwFinPrintCss = css;
  }

  /* ------------------------------------------------------------------ */
  /* 彈窗（沿用專案既有 mr-modal 樣式）                                   */
  /* ------------------------------------------------------------------ */

  function openModal(opts) {
    const cfg = opts || {};
    const backdrop = document.createElement("div");
    backdrop.className = "mr-modal-backdrop";
    backdrop.setAttribute("role", "presentation");
    backdrop.innerHTML =
      '<div class="mr-modal" role="dialog" aria-modal="true">' +
      '<div class="mr-modal-hd"><div class="title">' + esc(cfg.title || "") + "</div>" +
      '<button class="mr-modal-close" type="button" aria-label="關閉">×</button></div>' +
      '<div class="mr-modal-bd">' + (cfg.bodyHtml || "") + "</div>" +
      '<div class="mr-modal-ft">' + (cfg.footerHtml || "") + "</div>" +
      "</div>";
    document.body.appendChild(backdrop);
    const modal = backdrop.querySelector(".mr-modal");
    if (modal) {
      if (cfg.width) modal.style.width = cfg.width;
      modal.style.maxHeight = "88vh";
      modal.style.display = "grid";
      modal.style.gridTemplateRows = "auto 1fr auto";
      const bd = modal.querySelector(".mr-modal-bd");
      if (bd) {
        bd.style.overflowY = "auto";
        bd.style.overflowX = "hidden";
      }
    }
    const close = function () {
      document.removeEventListener("keydown", onKey);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    };
    const onKey = function (e) {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    const closeBtn = backdrop.querySelector(".mr-modal-close");
    if (closeBtn) closeBtn.onclick = close;
    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop) close();
    });
    return { el: backdrop, modal: modal, close: close };
  }

  function confirmDialog(opts) {
    const cfg = opts || {};
    return new Promise(function (resolve) {
      const m = openModal({
        title: cfg.title || "確認操作",
        width: "min(88vw, 460px)",
        bodyHtml:
          '<div style="display:grid;gap:12px;">' +
          '<div style="padding:12px 14px;border-radius:14px;background:rgba(220,38,38,.08);border:1.5px solid rgba(220,38,38,.22);color:#991b1b;font-weight:800;font-size:calc(13px * var(--fs, 1));line-height:1.7;">' +
          esc(cfg.message || "確定要執行此操作嗎？") + "</div></div>",
        footerHtml:
          '<button class="btn btn-ghost" type="button" id="finConfirmCancel">取消</button>' +
          '<button class="btn btn-danger" type="button" id="finConfirmOk">' + esc(cfg.okText || "確認刪除") + "</button>"
      });
      let done = false;
      const finish = function (v) {
        if (done) return;
        done = true;
        m.close();
        resolve(v);
      };
      const okBtn = m.modal && m.modal.querySelector("#finConfirmOk");
      const cancelBtn = m.modal && m.modal.querySelector("#finConfirmCancel");
      if (okBtn) okBtn.onclick = function () { finish(true); };
      if (cancelBtn) cancelBtn.onclick = function () { finish(false); };
    });
  }

  /* ------------------------------------------------------------------ */
  /* 常數                                                                */
  /* ------------------------------------------------------------------ */

  const KIND = {
    income: { key: "income", label: "收入", color: "#15803d", bg: "rgba(22,163,74,.10)" },
    expense: { key: "expense", label: "支出", color: "#b91c1c", bg: "rgba(220,38,38,.10)" }
  };

  const DEFAULT_CONFIG = {
    incomeCategories: ["管理費", "清潔費", "停車費", "水電代收", "廣告收入", "活動收入", "利息收入", "政府補助", "其他收入"],
    expenseCategories: ["人事薪資", "水電費", "清潔維護", "修繕工程", "保險費", "交際費", "稅捐規費", "設備採購", "公共基金", "超商手續費", "其他支出"],
    bookTypes: ["活存", "定存", "現金", "其他"],
    incomeTargets: [],
    expenseTargets: [],
    /* 管理費以外可自訂的費用名目（例如：汽車車位清潔費、機車車位清潔費、其他費用） */
    feeCategories: [],
    /* 催收通知函的可自訂內容（空白＝沿用系統預設用語） */
    notice: {
      docTitle: "",
      signer: "",
      contact: "",
      dueDays: 15,
      subject: "",
      closing: "",
      note: ""
    },
    /* PDF 匯出抬頭設定：LOGO、表單編號格式與副標語（社區代號留空時採用社區帳號的 username） */
    pdfHeader: {
      logo: "",
      companyCode: "NW",
      communityCode: "",
      formCodes: { day: "D", month: "M", year: "Y", custom: "C" },
      detailFormCodes: { income: "IN", expense: "EX" },
      subtitle: "QAi生活網　財報系統產出"
    },
    /* PDF 簽核欄位預設名稱（可於匯出 PDF 時自訂名稱，並記住設定） */
    pdfSigns: ["主任委員", "副主任委員", "財務委員", "監察委員", "物業公司", "製表人"],
    /* 管理費／費用名目的預設起算月份（YYYY-MM；可於「設定」子分頁統一設定，個別住戶仍可自訂覆寫） */
    feeStartMonth: ""
  };

  /** 財報類型 → 類別設定的 key */
  const CATEGORY_KEYS = {
    income: "incomeCategories",
    expense: "expenseCategories"
  };

  /** 收入折扣預設對應的支出類別（超商繳費手續費） */
  const DEFAULT_DISCOUNT_CATEGORY = "超商手續費";

  /** 財報類型 → 對象名單設定的 key */
  const TARGET_KEYS = {
    income: "incomeTargets",
    expense: "expenseTargets"
  };

  const TABS = [
    { id: "overview", label: "總覽", desc: "當月收入、支出、餘額與管理費收繳狀況" },
    { id: "income", label: "收入明細", desc: "收入紀錄的新增、編輯與統計" },
    { id: "expense", label: "支出明細", desc: "支出紀錄的新增、編輯與統計" },
    { id: "bank", label: "銀行明細", desc: "社區帳本列表，可進入各帳本檢視存入／提出紀錄與餘額" },
    { id: "unpaid", label: "欠費明細", desc: "住戶管理費與其他費用欠費列表，依編號排列" },
    { id: "fees", label: "管理費", desc: "住戶管理費金額維護，套用於總覽的未繳管理費計算" },
    { id: "report", label: "報表匯出", desc: "期間統計、分類統計與 Excel／PDF 匯出" },
    { id: "incomeCats", label: "收入名單", desc: "自動帶入社區住戶與委員帳號作為收入對象，套用於收入明細的「對象」選項" },
    { id: "expenseCats", label: "支出名單", desc: "支出對象名單維護，套用於支出明細的「對象」選項" },
    { id: "settings", label: "設定", desc: "收入類別、支出類別與帳本類型設定" }
  ];

  /* ------------------------------------------------------------------ */
  /* Model                                                               */
  /* ------------------------------------------------------------------ */

  const Model = {
    KIND: KIND,
    DEFAULT_CONFIG: DEFAULT_CONFIG,

    /* 角色權限：admin／manager(community) 可讀寫刪；finance(財務) 可讀寫但不可刪除 */
    hasPermission: function (role, action) {
      const r = String(role || "").toLowerCase();
      const isAdmin = r === "admin" || r === "super_admin" || r === "community_admin";
      const isManager = r === "manager" || r === "community" || r === "management";
      const isFinance = r === "finance" || r === "財務" || r === "財務人員";
      switch (String(action || "")) {
        case "read":
        case "export":
          return true;
        case "write":
          return isAdmin || isManager || isFinance;
        case "delete":
          return isAdmin || isManager;
        default:
          return false;
      }
    },

    /** 角色顯示名稱（用於頁面上的權限提示） */
    roleLabel: function (role) {
      const r = String(role || "").toLowerCase();
      if (r === "admin" || r === "super_admin" || r === "community_admin") return "管理員";
      if (r === "manager" || r === "community" || r === "management") return "主管";
      if (r === "finance" || r === "財務" || r === "財務人員") return "財務";
      return "唯讀";
    },

    txCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeTx");
    },

    bankCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeBank");
    },

    bookCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeBooks");
    },

    configDoc: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeConfig").doc("config");
    },

    feeCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeFee");
    },

    budgetCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeBudgets");
    },

    /** 儲存類別、帳本類型與對象名單設定 */
    saveConfig: function (db, cid, payload, ctx) {
      const data = {
        incomeCategories: cleanList(payload && payload.incomeCategories),
        expenseCategories: cleanList(payload && payload.expenseCategories),
        bookTypes: cleanList(payload && payload.bookTypes),
        incomeTargets: cleanList(payload && payload.incomeTargets),
        expenseTargets: cleanList(payload && payload.expenseTargets),
        updatedAt: serverTs(),
        updatedBy: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      };
      // 其他費用名目（未帶入時不覆寫既有值）
      if (payload && Array.isArray(payload.feeCategories)) {
        data.feeCategories = cleanList(payload.feeCategories);
      }
      // 財報系統啟用日期（未帶入時不覆寫既有值）
      if (payload && typeof payload.enableDate === "string") {
        const ed = payload.enableDate.trim();
        data.enableDate = /^\d{4}-\d{2}-\d{2}$/.test(ed) ? ed : "";
      }
      // 管理費／費用名目的預設起算月份（未帶入時不覆寫既有值）
      if (payload && typeof payload.feeStartMonth === "string") {
        const fs = payload.feeStartMonth.trim();
        data.feeStartMonth = /^\d{4}-\d{2}$/.test(fs) ? fs : "";
      }
      // 定期收支項目（未帶入時不覆寫既有值）
      if (payload && Array.isArray(payload.recurring)) {
        data.recurring = Model.normalizeRecurring(payload.recurring);
      }
      // 催收通知函內容設定（未帶入時不覆寫既有值）
      if (payload && payload.notice && typeof payload.notice === "object") {
        data.notice = Model.normalizeNotice(payload.notice);
      }
      // PDF 抬頭設定（LOGO、表單編號格式、副標語）
      if (payload && payload.pdfHeader && typeof payload.pdfHeader === "object") {
        data.pdfHeader = Model.normalizePdfHeader(payload.pdfHeader);
      }
      // PDF 簽核欄位名稱（未帶入時不覆寫既有值）
      if (payload && Array.isArray(payload.pdfSigns)) {
        data.pdfSigns = Model.normalizePdfSigns(payload.pdfSigns);
      }
      // 各費用名目「帶入的車位類別」設定（未帶入時不覆寫既有值）
      if (payload && payload.feeParkingSel && typeof payload.feeParkingSel === "object") {
        data.feeParkingSel = Model.normalizeFeeParkingSel(payload.feeParkingSel);
      }
      return Model.configDoc(db, cid).set(data, { merge: true });
    },

    /** 各費用名目「帶入的車位類別」：正規化為 { [費用名目]: [車位類別, ...] } */
    normalizeFeeParkingSel: function (v) {
      const src = (v && typeof v === "object" && !Array.isArray(v)) ? v : {};
      const out = {};
      Object.keys(src).forEach(function (k) {
        const key = String(k || "").trim();
        if (!key) return;
        const arr = Array.isArray(src[k]) ? src[k] : [];
        out[key] = arr.map(function (x) { return String(x || "").trim(); }).filter(Boolean);
      });
      return out;
    },

    /** PDF 抬頭設定：正規化欄位 */
    normalizePdfHeader: function (h) {
      const src = h || {};
      const def = DEFAULT_CONFIG.pdfHeader;
      const codes = src.formCodes || {};
      const dCodes = src.detailFormCodes || {};
      return {
        logo: String(src.logo || "").trim(),
        companyCode: String(src.companyCode || def.companyCode || "").trim(),
        communityCode: String(src.communityCode || def.communityCode || "").trim(),
        formCodes: {
          day: String(codes.day || def.formCodes.day || "").trim(),
          month: String(codes.month || def.formCodes.month || "").trim(),
          year: String(codes.year || def.formCodes.year || "").trim(),
          custom: String(codes.custom || def.formCodes.custom || "").trim()
        },
        detailFormCodes: {
          income: String(dCodes.income || def.detailFormCodes.income || "").trim(),
          expense: String(dCodes.expense || def.detailFormCodes.expense || "").trim()
        },
        subtitle: String(src.subtitle != null ? src.subtitle : def.subtitle)
      };
    },

    /** PDF 簽核欄位名稱：正規化為去除空白、去重（保留順序）的名稱陣列；全空時退回預設 */
    normalizePdfSigns: function (list) {
      const def = DEFAULT_CONFIG.pdfSigns;
      if (!Array.isArray(list)) return def.slice();
      const seen = {};
      const out = [];
      list.forEach(function (x) {
        const v = String(x == null ? "" : x).trim();
        if (!v || seen[v]) return;
        seen[v] = true;
        out.push(v);
      });
      return out.length ? out : def.slice();
    },

    /** 催收通知函內容設定：正規化欄位 */
    normalizeNotice: function (n) {
      const src = n || {};
      const days = toNum(src.dueDays, 15);
      return {
        docTitle: String(src.docTitle || "").trim(),
        signer: String(src.signer || "").trim(),
        contact: String(src.contact || "").trim(),
        dueDays: Math.min(120, Math.max(1, Math.round(days) || 15)),
        subject: String(src.subject || "").trim(),
        closing: String(src.closing || "").trim(),
        note: String(src.note || "").trim()
      };
    },

    /** 定期收支項目：正規化欄位（僅保留有科目且有金額者） */
    normalizeRecurring: function (list) {
      return (Array.isArray(list) ? list : []).map(function (it) {
        const day = toNum(it && it.day, 1);
        return {
          id: String((it && it.id) || "").trim() || genId("rec"),
          kind: (it && it.kind) === "income" ? "income" : "expense",
          category: String((it && it.category) || "").trim(),
          target: String((it && it.target) || "").trim(),
          amount: toNum(it && it.amount, 0),
          bookId: String((it && it.bookId) || "").trim(),
          day: Math.min(28, Math.max(1, Math.round(day) || 1)),
          note: String((it && it.note) || "").trim(),
          active: !(it && it.active === false)
        };
      }).filter(function (it) { return it.category && it.amount > 0; });
    },

    saveTx: function (db, cid, payload, ctx) {
      const col = Model.txCol(db, cid);
      const actor = { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") };
      const data = {
        kind: payload.kind === "expense" ? "expense" : "income",
        date: String(payload.date || "").trim(),
        category: String(payload.category || "").trim(),
        amount: toNum(payload.amount, 0),
        target: String(payload.target || "").trim(),
        method: String(payload.method || "").trim(),
        bookId: String(payload.bookId || "").trim(),
        months: cleanList(payload.months).filter(function (mm) { return /^\d{4}-\d{2}$/.test(mm); }).sort(),
        receiptNo: String(payload.receiptNo || "").trim(),
        receiptImg: String(payload.receiptImg || "").trim(),
        note: String(payload.note || "").trim(),
        updatedAt: serverTs(),
        updatedBy: actor
      };
      /* 折扣金額（收入用）：若有填入，系統會自動產生一筆對應的支出明細 */
      if (payload.kind !== "expense") {
        data.discount = toNum(payload.discount, 0);
        data.discountCategory = String(payload.discountCategory || "").trim();
      }
      /* 關聯明細 id（支出用）：由收入折扣自動產生的支出會記錄對應的收入 id */
      if (payload.linkedTxId) {
        data.linkedTxId = String(payload.linkedTxId).trim();
      }
      /* 異動歷程：由呼叫端帶入（含本次動作），最多保留 30 筆 */
      if (Array.isArray(payload.history) && payload.history.length) {
        data.history = payload.history.slice(-30);
      }
      if (payload.id) {
        return col.doc(String(payload.id)).set(data, { merge: true }).then(function () { return String(payload.id); });
      }
      const newId = genId("ftx");
      data.createdAt = serverTs();
      data.createdBy = actor;
      if (!data.history) data.history = [{ at: nowStamp(), by: actor.name, action: "create" }];
      return col.doc(newId).set(data, { merge: true }).then(function () { return newId; });
    },

    removeTx: function (db, cid, id) {
      return Model.txCol(db, cid).doc(String(id)).delete();
    },

    /** 批次新增財報明細（回傳實際寫入筆數） */
    saveTxBatch: function (db, cid, payloads, ctx) {
      const list = (Array.isArray(payloads) ? payloads : []).filter(Boolean);
      if (!list.length) return Promise.resolve(0);
      return Promise.all(list.map(function (p) {
        return Model.saveTx(db, cid, p, ctx);
      })).then(function () { return list.length; });
    },

    /** 儲存帳本 */
    saveBook: function (db, cid, payload, ctx) {
      const col = Model.bookCol(db, cid);
      const data = {
        name: String(payload.name || "").trim(),
        type: String(payload.type || "").trim(),
        openingBalance: toNum(payload.openingBalance, 0),
        openingDate: String(payload.openingDate || "").trim(),
        accountNo: String(payload.accountNo || "").trim(),
        note: String(payload.note || "").trim(),
        order: toNum(payload.order, 0),
        updatedAt: serverTs(),
        updatedBy: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      };
      if (payload.id) {
        return col.doc(String(payload.id)).set(data, { merge: true });
      }
      data.createdAt = serverTs();
      data.createdBy = data.updatedBy;
      return col.doc(genId("fbook")).set(data, { merge: true });
    },

    removeBook: function (db, cid, id) {
      return Model.bookCol(db, cid).doc(String(id)).delete();
    },

    saveBank: function (db, cid, payload, ctx) {
      const col = Model.bankCol(db, cid);
      const data = {
        bookId: String(payload.bookId || "").trim(),
        bookName: String(payload.bookName || "").trim(),
        date: String(payload.date || "").trim(),
        summary: String(payload.summary || "").trim(),
        deposit: toNum(payload.deposit, 0),
        withdraw: toNum(payload.withdraw, 0),
        note: String(payload.note || "").trim(),
        updatedAt: serverTs(),
        updatedBy: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      };
      if (payload.id) {
        return col.doc(String(payload.id)).set(data, { merge: true });
      }
      data.createdAt = serverTs();
      data.createdBy = data.updatedBy;
      return col.doc(genId("fbk")).set(data, { merge: true });
    },

    removeBank: function (db, cid, id) {
      return Model.bankCol(db, cid).doc(String(id)).delete();
    },

    /** 住戶管理費（文件 ID 即 users 文件的 uid） */
    saveFee: function (db, cid, payload, ctx) {
      const col = Model.feeCol(db, cid);
      const start = String(payload.startMonth || "").trim();
      const data = {
        userId: String(payload.userId || "").trim(),
        unit: String(payload.unit || "").trim(),
        name: String(payload.name || "").trim(),
        amount: toNum(payload.amount, 0),
        startMonth: /^\d{4}-\d{2}$/.test(start) ? start : "",
        note: String(payload.note || "").trim(),
        updatedAt: serverTs(),
        updatedBy: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      };
      if (!data.userId) return Promise.reject(new Error("缺少住戶識別碼"));
      return col.doc(data.userId).set(data, { merge: true });
    },

    removeFee: function (db, cid, id) {
      return Model.feeCol(db, cid).doc(String(id)).delete();
    },

    /** 其他費用名目（文件 ID 即 users 文件的 uid；items 為 [{category, amount, startMonth, note}]） */
    feeExtraCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeFeeExtra");
    },

    saveFeeExtra: function (db, cid, payload, ctx) {
      const col = Model.feeExtraCol(db, cid);
      const items = (Array.isArray(payload && payload.items) ? payload.items : []).map(function (it) {
        const start = String((it && it.startMonth) || "").trim();
        return {
          category: String((it && it.category) || "").trim(),
          amount: toNum(it && it.amount, 0),
          startMonth: /^\d{4}-\d{2}$/.test(start) ? start : "",
          note: String((it && it.note) || "").trim(),
          spaces: (Array.isArray(it && it.spaces) ? it.spaces : []).map(function (x) { return String(x || ""); }).filter(Boolean)
        };
      }).filter(function (it) { return it.category; });
      const data = {
        userId: String((payload && payload.userId) || "").trim(),
        unit: String((payload && payload.unit) || "").trim(),
        name: String((payload && payload.name) || "").trim(),
        items: items,
        updatedAt: serverTs(),
        updatedBy: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      };
      if (!data.userId) return Promise.reject(new Error("缺少住戶識別碼"));
      if (!items.length) return col.doc(data.userId).delete();
      return col.doc(data.userId).set(data, { merge: true });
    },

    /** 年度財務預算（文件 ID 即年度，例如 2027） */
    saveBudget: function (db, cid, payload, ctx) {
      const year = String((payload && payload.year) || "").trim();
      if (!/^\d{4}$/.test(year)) return Promise.reject(new Error("年度格式錯誤"));
      const items = (Array.isArray(payload && payload.items) ? payload.items : []).map(function (it) {
        return {
          kind: it && it.kind === "expense" ? "expense" : "income",
          category: String((it && it.category) || "").trim(),
          amount: toNum(it && it.amount, 0)
        };
      }).filter(function (it) { return it.category; });
      return Model.budgetCol(db, cid).doc(year).set({
        year: year,
        items: items,
        updatedAt: serverTs(),
        updatedBy: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      }, { merge: true });
    },

    noticeCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeNotices");
    },

    /** 管理費催收通知函（供免登入公開頁讀取） */
    saveNotice: function (db, cid, payload, ctx) {
      const p = payload || {};
      const months = (Array.isArray(p.months) ? p.months : []).map(function (x) {
        return {
          month: String((x && x.month) || "").trim(),
          amount: toNum(x && x.amount, 0),
          paid: toNum(x && x.paid, 0),
          owe: toNum(x && x.owe, 0)
        };
      });
      const sumMonths = function (key) {
        return months.reduce(function (a, x) { return a + toNum(x && x[key], 0); }, 0);
      };
      const data = {
        communityId: String(cid || ""),
        communityName: String(p.communityName || "").trim(),
        residentId: String(p.residentId || "").trim(),
        unit: String(p.unit || "").trim(),
        name: String(p.name || "").trim(),
        issuedAt: String(p.issuedAt || "").trim(),
        deadline: String(p.deadline || "").trim(),
        contact: String(p.contact || "").trim(),
        note: String(p.note || "").trim(),
        docTitle: String(p.docTitle || "").trim(),
        signer: String(p.signer || "").trim(),
        subject: String(p.subject || "").trim(),
        closing: String(p.closing || "").trim(),
        months: months,
        channels: cleanList(p.channels),
        totalAmount: p.totalAmount != null ? toNum(p.totalAmount, 0) : sumMonths("amount"),
        totalPaid: p.totalPaid != null ? toNum(p.totalPaid, 0) : sumMonths("paid"),
        totalOwe: p.totalOwe != null ? toNum(p.totalOwe, 0) : sumMonths("owe"),
        updatedAt: serverTs(),
        updatedBy: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      };
      const id = String((ctx && ctx.noticeId) || "").trim() || genId("fn");
      return Model.noticeCol(db, cid).doc(id).set(data, { merge: true }).then(function () { return id; });
    },

    /** 追加通知紀錄的發送管道（同一份通知可多次、多管道發送） */
    updateNoticeChannels: function (db, cid, id, channels) {
      return Model.noticeCol(db, cid).doc(String(id)).set({
        channels: cleanList(channels),
        notifiedAt: serverTs()
      }, { merge: true });
    },

    removeNotice: function (db, cid, id) {
      return Model.noticeCol(db, cid).doc(String(id)).delete();
    },

    auditCol: function (db, cid) {
      return db.collection("communities").doc(cid).collection("financeAudit");
    },

    /** 稽核紀錄：刪除等需留痕的動作（含當時的紀錄快照與原因） */
    saveAudit: function (db, cid, payload, ctx) {
      const p = payload || {};
      const data = {
        action: String(p.action || "").trim(),
        summary: String(p.summary || "").trim(),
        reason: String(p.reason || "").trim(),
        detail: p.detail && typeof p.detail === "object" ? p.detail : {},
        at: nowStamp(),
        atTs: serverTs(),
        by: { uid: String((ctx && ctx.uid) || ""), name: String((ctx && ctx.name) || "") }
      };
      return Model.auditCol(db, cid).doc(genId("fa")).set(data, { merge: true });
    },

    /** 依期間彙整財報與帳本資料 */
    aggregate: function (txList, bankList, range, books) {
      const from = String((range && range.from) || "");
      const to = String((range && range.to) || "");
      const inRange = function (row) {
        const d = String((row && row.date) || "");
        if (from && d < from) return false;
        if (to && d > to) return false;
        return true;
      };

      const pick = (Array.isArray(txList) ? txList : []).filter(inRange);
      let income = 0;
      let expense = 0;
      const incomeByCat = {};
      const expenseByCat = {};
      const monthly = {};

      pick.forEach(function (t) {
        const amt = toNum(t.amount, 0);
        const cat = String(t.category || "未分類") || "未分類";
        const mk = String(t.date || "").slice(0, 7) || "未知";
        if (!monthly[mk]) monthly[mk] = { month: mk, income: 0, expense: 0 };
        if (t.kind === "expense") {
          expense += amt;
          expenseByCat[cat] = (expenseByCat[cat] || 0) + amt;
          monthly[mk].expense += amt;
        } else {
          income += amt;
          incomeByCat[cat] = (incomeByCat[cat] || 0) + amt;
          monthly[mk].income += amt;
        }
      });

      const toRows = function (map, total) {
        return Object.keys(map).map(function (k) {
          return {
            category: k,
            amount: map[k],
            pct: total > 0 ? (map[k] / total) * 100 : 0
          };
        }).sort(function (a, b) { return b.amount - a.amount; });
      };

      const monthlyRows = Object.keys(monthly).sort().map(function (k) {
        const m = monthly[k];
        m.net = m.income - m.expense;
        return m;
      });

      const bankRows = (Array.isArray(bankList) ? bankList : []).filter(inRange);
      let bankIn = 0;
      let bankOut = 0;
      bankRows.forEach(function (b) {
        bankIn += toNum(b.deposit, 0);
        bankOut += toNum(b.withdraw, 0);
      });
      let bankAllIn = 0;
      let bankAllOut = 0;
      (Array.isArray(bankList) ? bankList : []).forEach(function (b) {
        bankAllIn += toNum(b.deposit, 0);
        bankAllOut += toNum(b.withdraw, 0);
      });
      let bookOpening = 0;
      (Array.isArray(books) ? books : []).forEach(function (bk) {
        bookOpening += toNum(bk.openingBalance, 0);
      });

      /* 財報明細若指定收款方式（帳本），視為該帳本的存入／提出 */
      const bookIdOf = function (t) {
        const explicit = String((t && t.bookId) || "");
        if (explicit) return explicit;
        const name = String((t && t.method) || "");
        if (!name) return "";
        const bk = (Array.isArray(books) ? books : []).find(function (x) { return String(x.name || "") === name; });
        return bk ? String(bk.id) : "";
      };
      const flowIn = function (t) { return bookIdOf(t) ? (t.kind === "expense" ? 0 : toNum(t.amount, 0)) : 0; };
      const flowOut = function (t) { return bookIdOf(t) ? (t.kind === "expense" ? toNum(t.amount, 0) : 0) : 0; };
      let txAllIn = 0;
      let txAllOut = 0;
      let txIn = 0;
      let txOut = 0;
      (Array.isArray(txList) ? txList : []).forEach(function (t) {
        txAllIn += flowIn(t);
        txAllOut += flowOut(t);
      });
      pick.forEach(function (t) {
        txIn += flowIn(t);
        txOut += flowOut(t);
      });

      return {
        from: from,
        to: to,
        countIncome: pick.filter(function (t) { return t.kind !== "expense"; }).length,
        countExpense: pick.filter(function (t) { return t.kind === "expense"; }).length,
        totalIncome: income,
        totalExpense: expense,
        net: income - expense,
        incomeByCat: toRows(incomeByCat, income),
        expenseByCat: toRows(expenseByCat, expense),
        monthly: monthlyRows,
        bankIn: bankIn + txIn,
        bankOut: bankOut + txOut,
        bankOpening: bookOpening,
        bankBalance: bookOpening + bankAllIn - bankAllOut + txAllIn - txAllOut,
        transactions: pick,
        bankRows: bankRows
      };
    }
  };

  /* ------------------------------------------------------------------ */
  /* Export（Excel / PDF）                                               */
  /* ------------------------------------------------------------------ */

  const Export = {
    buildFilename: function (communityName, label, from, to) {
      const rng = [from, to].filter(Boolean).join("_") || "全部";
      return sanitizeFilename(communityName) + "_財報系統_" + label + "_" + rng + ".xlsx";
    },

    toExcel: function (opts) {
      const cfg = opts || {};
      const XLSX = window.XLSX;
      if (!XLSX) {
        toast("Excel 元件尚未載入，請稍後再試", true);
        return false;
      }
      const txList = Array.isArray(cfg.txList) ? cfg.txList : [];
      const bankList = Array.isArray(cfg.bankList) ? cfg.bankList : [];
      const agg = cfg.agg || Model.aggregate([], [], {}, []);

      const txRows = function (kind) {
        return txList.filter(function (t) { return (kind === "expense" ? t.kind === "expense" : t.kind !== "expense"); })
          .map(function (t) {
            return {
              "日期": t.date || "",
              "沖銷月份": (t.months || []).join("、"),
              "類別": t.category || "",
              "對象": t.target || "",
              "金額": toNum(t.amount, 0),
              "收款方式": t.method || "",
              "單據編號": t.receiptNo || "",
              "備註": t.note || ""
            };
          });
      };
      const bankRows = bankList.map(function (b) {
        return {
          "日期": b.date || "",
          "帳本": b.bookName || "",
          "摘要": b.summary || "",
          "存入": toNum(b.deposit, 0),
          "提出": toNum(b.withdraw, 0),
          "餘額": toNum(b.balance, 0),
          "備註": b.note || ""
        };
      });
      const monthRows = (agg.monthly || []).map(function (m) {
        return { "月份": m.month, "收入": m.income, "支出": m.expense, "淨額": m.net };
      });
      const catRows = [];
      (agg.incomeByCat || []).forEach(function (r) {
        catRows.push({ "類型": "收入", "類別": r.category, "金額": r.amount, "佔比(%)": Number(r.pct.toFixed(2)) });
      });
      (agg.expenseByCat || []).forEach(function (r) {
        catRows.push({ "類型": "支出", "類別": r.category, "金額": r.amount, "佔比(%)": Number(r.pct.toFixed(2)) });
      });
      const summaryRows = [
        { "項目": "期間起", "值": agg.from || "全部" },
        { "項目": "期間迄", "值": agg.to || "全部" },
        { "項目": "收入合計", "值": agg.totalIncome },
        { "項目": "支出合計", "值": agg.totalExpense },
        { "項目": "淨額", "值": agg.net },
        { "項目": "銀行期末餘額", "值": agg.bankBalance }
      ];
      const fees = cfg.fees || null;
      if (fees) {
        summaryRows.splice(3, 0, { "項目": "應收收入（管理費收入）", "值": fees.due });
        summaryRows.push({ "項目": "應付支出", "值": agg.totalExpense });
        if (fees.rate !== null && fees.rate !== undefined) {
          summaryRows.push({ "項目": "管理費實收", "值": fees.received });
          summaryRows.push({ "項目": "管理費達成率", "值": fees.rate.toFixed(1) + "%" });
        }
      }

      try {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), "報表摘要");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txRows("income"), { header: ["日期", "沖銷月份", "類別", "對象", "金額", "收款方式", "單據編號", "備註"] }), "收入明細");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txRows("expense"), { header: ["日期", "沖銷月份", "類別", "對象", "金額", "收款方式", "單據編號", "備註"] }), "支出明細");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bankRows, { header: ["日期", "帳本", "摘要", "存入", "提出", "餘額", "備註"] }), "銀行明細");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(monthRows, { header: ["月份", "收入", "支出", "淨額"] }), "月報表");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(catRows, { header: ["類型", "類別", "金額", "佔比(%)"] }), "分類統計");
        XLSX.writeFile(wb, Export.buildFilename(cfg.communityName, "全部", agg.from, agg.to));
        return true;
      } catch (e) {
        console.warn("[finance] excel export failed", e);
        toast("匯出失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
        return false;
      }
    },

    /** PDF 抬頭設定：合併使用者設定與預設值，確保所有欄位皆有值 */
    resolvePdfHeader: function (cfg) {
      const def = DEFAULT_CONFIG.pdfHeader;
      const src = cfg && typeof cfg === "object" ? cfg : {};
      const codes = src.formCodes || {};
      const dCodes = src.detailFormCodes || {};
      return {
        logo: String(src.logo || "").trim(),
        companyCode: String(src.companyCode || def.companyCode || "").trim(),
        communityCode: String(src.communityCode || def.communityCode || "").trim(),
        formCodes: {
          day: String(codes.day != null ? codes.day : def.formCodes.day).trim(),
          month: String(codes.month != null ? codes.month : def.formCodes.month).trim(),
          year: String(codes.year != null ? codes.year : def.formCodes.year).trim(),
          custom: String(codes.custom != null ? codes.custom : def.formCodes.custom).trim()
        },
        detailFormCodes: {
          income: String(dCodes.income != null ? dCodes.income : def.detailFormCodes.income).trim(),
          expense: String(dCodes.expense != null ? dCodes.expense : def.detailFormCodes.expense).trim()
        },
        subtitle: String(src.subtitle != null ? src.subtitle : def.subtitle)
      };
    },

    /** 依本期收支自動產生備註／建議文字 */
    autoNote: function (kind, agg, fees) {
      const a = agg || {};
      const scope = kind === "year" ? "本年度" : kind === "month" ? "本月" : "本日";
      const topCat = function (list) {
        if (!Array.isArray(list) || !list.length) return null;
        return list.slice().sort(function (x, y) { return toNum(y.amount, 0) - toNum(x.amount, 0); })[0];
      };
      const money = function (v) { return fmtMoney(v) + " 元"; };
      const pct = function (n, t) { return t > 0 ? (n / t * 100).toFixed(1) + "%" : "0.0%"; };
      const hasData = toNum(a.totalIncome, 0) || toNum(a.totalExpense, 0) ||
        (a.incomeByCat || []).length || (a.expenseByCat || []).length;
      if (!hasData) return scope + "尚無收支紀錄，各項數據為 0，無異常事項。";
      const incTotal = (a.incomeByCat || []).reduce(function (s, r) { return s + r.amount; }, 0);
      const parts = [];
      parts.push(scope + "收入 " + money(a.totalIncome) + "、支出 " + money(a.totalExpense) +
        "，收支淨額 " + money(a.net) + "。");
      const topExp = topCat(a.expenseByCat);
      if (topExp && toNum(topExp.amount, 0) > 0) {
        parts.push("支出以「" + topExp.category + "」" + money(topExp.amount) + "為大宗（占比 " + pct(topExp.amount, a.totalExpense) + "）。");
      }
      const topInc = topCat(a.incomeByCat);
      if (topInc && toNum(topInc.amount, 0) > 0) {
        parts.push("收入主要來自「" + topInc.category + "」" + money(topInc.amount) + "（占比 " + pct(topInc.amount, incTotal) + "）。");
      }
      if (fees && fees.rate !== null && fees.rate !== undefined) {
        parts.push("管理費收繳率 " + fees.rate.toFixed(1) + "％（實收 " + money(fees.received) + "／應收 " + money(fees.due) + "）。");
      }
      parts.push(toNum(a.net, 0) >= 0 ? "本期收支為結餘，財務狀況正常。" : "本期收支為短絀，建議檢視並控管支出項目。");
      return parts.join("");
    },

    buildPrintHtml: function (opts) {
      const cfg = opts || {};
      const agg = cfg.agg || {};
      const txList = Array.isArray(cfg.txList) ? cfg.txList : [];
      const bankList = Array.isArray(cfg.bankList) ? cfg.bankList : [];
      const books = Array.isArray(cfg.books) ? cfg.books : [];
      const from = String(agg.from || "");
      const to = String(agg.to || "");
      const inRange = function (d) {
        d = String(d || "");
        if (from && d < from) return false;
        if (to && d > to) return false;
        return true;
      };
      const communityText = esc(cfg.communityName || "—");
      const preset = cfg.preset || "custom";
      const reportTitle = { day: "日報表", month: "月報表", year: "年報表", custom: "區間報表" }[preset] || "財報系統";
      const fees = cfg.fees || null;
      const stamp = nowStamp();
      const hdr = Export.resolvePdfHeader(cfg.pdfHeader);
      const formNo = [hdr.companyCode, hdr.communityCode, hdr.formCodes[preset] || "C",
        (from || stamp.slice(0, 10)).replace(/-/g, "")].filter(Boolean).join("-");
      const pct = function (n, t) { return t > 0 ? (n / t * 100).toFixed(1) + "%" : "0.0%"; };
      const num = function (v) { return '<td class="num">' + fmtMoney(v) + "</td>"; };
      const ctr = function (v) { return '<td class="ctr">' + esc(v) + "</td>"; };
      const moneyCell = function (n) { return num(n); };

      /* 各帳本於指定期間的存入／提出，以及累計至迄日的餘額 */
      const bookFlow = function () {
        return books.map(function (bk) {
          const id = String(bk.id || "");
          let dep = 0, wd = 0, allDep = 0, allWd = 0;
          bankList.forEach(function (b) {
            if (id && String(b.bookId || b.bookName || "") !== id && String(b.bookName || "") !== String(bk.name || "")) return;
            const d = String(b.date || "");
            if (inRange(d)) { dep += toNum(b.deposit, 0); wd += toNum(b.withdraw, 0); }
            if (!to || d <= to) { allDep += toNum(b.deposit, 0); allWd += toNum(b.withdraw, 0); }
          });
          const opening = toNum(bk.openingBalance, 0);
          return {
            name: bk.name || "未命名帳本",
            opening: opening,
            deposit: dep,
            withdraw: wd,
            balance: opening + allDep - allWd
          };
        });
      };

      /* 表頭 */
      const markLines = splitTwoLines(cfg.communityName);
      const logoHtml = hdr.logo
        ? '<img src="' + esc(hdr.logo) + '" style="width:40px;height:40px;object-fit:contain;border-radius:8px;" alt="LOGO"/>'
        : '<div class="mark">' + esc(markLines[0]) + '<br>' + esc(markLines[1]) + '</div>';
      const head = '<div class="doc-head">' +
        '<div class="brand">' + logoHtml +
        '<div class="nm">' + communityText + '<small>' + esc(hdr.subtitle) + '</small></div></div>' +
        '<div class="doc-meta">表單編號：<b>' + esc(formNo) + '</b><br>' +
        '匯出人：' + esc(cfg.exportedBy || "—") + '<br>列印時間：' + esc(stamp) + '</div></div>';
      const titleBar = '<div class="title"><h1>' + communityText + '　財務' + esc(reportTitle) + '</h1>' +
        '<div class="sub">報表期間：' + esc(from || "全部") + ' ～ ' + esc(to || "全部") + '　幣別：新台幣（元）</div></div>';
      const kv = function (rows) {
        return '<div class="kv">' + rows.map(function (r) {
          return '<div class="row"><div class="k">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + '</div></div>';
        }).join("") + "</div>";
      };
      const sec = function (no, text, inner, note) {
        return '<div class="sec"><h2>' + esc(no) + esc(text) +
          (note ? '<span class="n">' + esc(note) + '</span>' : "") + '</h2>' + inner + '</div>';
      };
      const stats = function (items) {
        return '<div class="stats">' + items.map(function (it) {
          return '<div class="stat ' + esc(it.cls || "") + '"><div class="k">' + esc(it.k) +
            '</div><div class="v">' + fmtMoney(it.v) + '<small>' + esc(it.u || "元") + '</small></div></div>';
        }).join("") + "</div>";
      };
      const tableHtml = function (headers, rows, foot) {
        const th = '<tr>' + headers.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") + "</tr>";
        const tr = rows.map(function (r) { return "<tr>" + r.map(function (c) { return String(c); }).join("") + "</tr>"; }).join("");
        const tf = foot ? '<tfoot><tr>' + foot.map(function (c) { return String(c); }).join("") + "</tr></tfoot>" : "";
        return '<table><thead>' + th + '</thead><tbody>' + (tr || '<tr><td colspan="' + headers.length + '" class="ctr" style="color:#6b7280;">無資料</td></tr>') + '</tbody>' + tf + '</table>';
      };

      /* 備註／建議：優先使用使用者手動填入的內容，留空時依本期收支自動產生 */
      const noteText = String(cfg.note == null ? "" : cfg.note).trim();
      const noteSec = function (no, title, kind) {
        return sec(no, title, '<div class="note">' + esc(noteText || Export.autoNote(kind, agg, fees)) + "</div>");
      };

      /* 簽核欄位（名稱可由設定自訂；未帶入時採預設） */
      const signBlock = function () {
        const by = String(cfg.exportedBy || "").trim();
        /* 直接採帶入的名稱（已為自訂後的名稱），不再對照固定清單，避免自訂名稱被過濾掉 */
        const selected = Array.isArray(cfg.signatures)
          ? cfg.signatures.map(function (n) { return String(n == null ? "" : n).trim(); }).filter(Boolean)
          : DEFAULT_CONFIG.pdfSigns.slice();
        const items = selected.map(function (n) { return [n, n === "製表人" ? by : ""]; });
        if (!items.length) return "";
        const cols = items.length;
        return '<div class="sign" style="grid-template-columns:repeat(' + cols + ',1fr);">' + items.map(function (it) {
          return '<div class="item"><div class="k">' + esc(it[0]) + '</div>' +
            '<div class="by">' + esc(it[1] || "") + "</div>" +
            '<div class="dt">簽章日期：　　　</div></div>';
        }).join("") + "</div>";
      };

      /* ==================== 日報表 ==================== */
      if (preset === "day") {
        const incomeTx = (agg.transactions || []).filter(function (t) { return t.kind !== "expense"; });
        const expenseTx = (agg.transactions || []).filter(function (t) { return t.kind === "expense"; });
        const incRows = incomeTx.map(function (t) {
          return ["<td>" + esc(t.receiptNo || "") + "</td>", "<td>" + esc(t.category || "") + "</td>",
            "<td>" + esc(t.target || "") + "</td>", moneyCell(t.amount), "<td>" + esc(t.method || "") + "</td>"];
        });
        const expRows = expenseTx.map(function (t) {
          return ["<td>" + esc(t.receiptNo || "") + "</td>", "<td>" + esc(t.category || "") + "</td>",
            "<td>" + esc(t.target || "") + "</td>", moneyCell(t.amount), "<td>" + esc(t.method || "") + "</td>"];
        });
        const flows = bookFlow();
        const bankRows = flows.map(function (f) {
          return ["<td>" + esc(f.name) + "</td>", moneyCell(f.deposit), moneyCell(f.withdraw), moneyCell(f.balance)];
        });
        const body =
          sec("一、", "本日收支彙總", stats([
            { k: "本日收入合計", v: agg.totalIncome, cls: "income" },
            { k: "本日支出合計", v: agg.totalExpense, cls: "expense" },
            { k: "本日收支淨額", v: agg.net },
            { k: "銀行帳戶餘額", v: agg.bankBalance }
          ]), from) +
          sec("二、", "收入明細（本日）", tableHtml(
            ["單據編號", "類別", "對象", "金額(元)", "收款方式"],
            incRows,
            ["<td>合計</td>", "<td></td>", "<td></td>", moneyCell(agg.totalIncome), "<td></td>"]
          ), incomeTx.length + " 筆") +
          sec("三、", "支出明細（本日）", tableHtml(
            ["單據編號", "類別", "對象", "金額(元)", "付款方式"],
            expRows,
            ["<td>合計</td>", "<td></td>", "<td></td>", moneyCell(agg.totalExpense), "<td></td>"]
          ), expenseTx.length + " 筆") +
          (fees ? sec("四、", "管理費收繳狀況（本月累計）", tableHtml(
            ["應收總額(元)", "實收總額(元)", "未收金額(元)", "收繳率"],
            [[moneyCell(fees.due), moneyCell(fees.received), moneyCell((fees.due || 0) - (fees.received || 0)),
              ctr(fees.rate !== null && fees.rate !== undefined ? fees.rate.toFixed(1) + "%" : "—")]]
          )) : "") +
          sec("五、", "銀行帳戶餘額（本日）", tableHtml(
            ["帳本／帳戶", "本日存入(元)", "本日提出(元)", "帳戶餘額(元)"],
            bankRows,
            ["<td>合計</td>", moneyCell(agg.bankIn), moneyCell(agg.bankOut), moneyCell(agg.bankBalance)]
          ));
        return head + titleBar + kv([
          ["社區名稱", cfg.communityName || "—"],
          ["統計範圍", (from || "全部") + " ～ " + (to || "全部")],
          ["製表人", cfg.exportedBy || "—"],
          ["複核", "—"]
        ]) + body +
          noteSec("六、", "備註事項", "day") +
          signBlock();
      }

      /* ==================== 月報表 ==================== */
      if (preset === "month") {
        const incCats = agg.incomeByCat || [];
        const expCats = agg.expenseByCat || [];
        const incPts = incCats.reduce(function (a, r) { return a + r.amount; }, 0);
        const catDual = '<div class="cols2">' +
          '<div><div class="sub-h">收入類別</div>' + tableHtml(
            ["類別", "金額(元)", "占比"],
            incCats.map(function (r) { return ["<td>" + esc(r.category) + "</td>", moneyCell(r.amount), ctr(pct(r.amount, incPts))]; }),
            ["<td>收入合計</td>", moneyCell(incPts), ctr("100%")]
          ) + "</div>" +
          '<div><div class="sub-h">支出類別</div>' + tableHtml(
            ["類別", "金額(元)", "占比"],
            expCats.map(function (r) { return ["<td>" + esc(r.category) + "</td>", moneyCell(r.amount), ctr(pct(r.amount, agg.totalExpense))]; }),
            ["<td>支出合計</td>", moneyCell(agg.totalExpense), ctr("100%")]
          ) + "</div></div>";
        const flows = bookFlow();
        const bankRows = flows.map(function (f) {
          return ["<td>" + esc(f.name) + "</td>", moneyCell(f.opening), moneyCell(f.deposit), moneyCell(f.withdraw), moneyCell(f.balance)];
        });
        const body =
          sec("一、", "本月收支彙總", stats([
            { k: "本月收入合計", v: agg.totalIncome, cls: "income" },
            { k: "本月支出合計", v: agg.totalExpense, cls: "expense" },
            { k: "本月收支淨額", v: agg.net },
            { k: "銀行期末餘額", v: agg.bankBalance }
          ]), from) +
          sec("二、", "收支類別統計", catDual) +
          (fees ? sec("三、", "管理費收繳統計", (function () {
            const col = fees.collection || {};
            const labelCell = function (t) { return "<td>" + esc(t) + "</td>"; };
            return tableHtml(
              ["項目", "金額(元)"],
              [
                [labelCell("本月應收已收"), moneyCell(col.curReceived)],
                [labelCell("本月應收未收"), moneyCell(col.curOwe)],
                [labelCell("前期應收本月已收"), moneyCell(col.priorPaid)],
                [labelCell("前期應收本月未收"), moneyCell(col.priorOwe)],
                [labelCell("預收"), moneyCell(col.advance)]
              ]
            );
          })()) : "") +
          sec("四、", "銀行帳戶月結", tableHtml(
            ["帳本／帳戶", "期初餘額(元)", "本月存入(元)", "本月提出(元)", "期末餘額(元)"],
            bankRows,
            ["<td>合計</td>", moneyCell(agg.bankOpening), moneyCell(agg.bankIn), moneyCell(agg.bankOut), moneyCell(agg.bankBalance)]
          ));
        return head + titleBar + kv([
          ["社區名稱", cfg.communityName || "—"],
          ["統計期間", (from || "全部") + " ～ " + (to || "全部")],
          ["製表人", cfg.exportedBy || "—"],
          ["複核", "—"]
        ]) + body +
          noteSec("五、", "重要事項與建議", "month") +
          signBlock();
      }

      /* ==================== 年報表 ==================== */
      if (preset === "year") {
        let bal = toNum(agg.bankOpening, 0);
        const monthRows = (agg.monthly || []).map(function (m) {
          const net = m.income - m.expense;
          bal += net;
          return ["<td>" + esc(m.month) + "</td>", moneyCell(m.income), moneyCell(m.expense),
            '<td class="num ' + (net >= 0 ? "pos" : "neg") + '">' + fmtMoney(net) + "</td>", moneyCell(bal)];
        });
        const incCats = agg.incomeByCat || [];
        const expCats = agg.expenseByCat || [];
        const incPts = incCats.reduce(function (a, r) { return a + r.amount; }, 0);
        const catDual = '<div class="cols2">' +
          '<div><div class="sub-h">年度收入類別</div>' + tableHtml(
            ["類別", "金額(元)", "占比"],
            incCats.map(function (r) { return ["<td>" + esc(r.category) + "</td>", moneyCell(r.amount), ctr(pct(r.amount, incPts))]; }),
            ["<td>合計</td>", moneyCell(incPts), ctr("100%")]
          ) + "</div>" +
          '<div><div class="sub-h">年度支出類別</div>' + tableHtml(
            ["類別", "金額(元)", "占比"],
            expCats.map(function (r) { return ["<td>" + esc(r.category) + "</td>", moneyCell(r.amount), ctr(pct(r.amount, agg.totalExpense))]; }),
            ["<td>合計</td>", moneyCell(agg.totalExpense), ctr("100%")]
          ) + "</div></div>";
        const body =
          sec("一、", "年度收支彙總", stats([
            { k: "年度收入合計", v: agg.totalIncome, cls: "income" },
            { k: "年度支出合計", v: agg.totalExpense, cls: "expense" },
            { k: "年度收支淨額", v: agg.net },
            { k: "銀行期末餘額", v: agg.bankBalance }
          ]), from) +
          sec("二、", "各月收支統計", tableHtml(
            ["月份", "收入(元)", "支出(元)", "淨額(元)", "累計餘額(元)"],
            monthRows,
            ["<td>全年合計</td>", moneyCell(agg.totalIncome), moneyCell(agg.totalExpense),
              '<td class="num ' + (agg.net >= 0 ? "pos" : "neg") + '">' + fmtMoney(agg.net) + "</td>", moneyCell(bal)]
          )) +
          sec("三、", "年度收支類別統計", catDual);
        return head + titleBar + kv([
          ["社區名稱", cfg.communityName || "—"],
          ["統計期間", (from || "全部") + " ～ " + (to || "全部")],
          ["製表人", cfg.exportedBy || "—"],
          ["複核", "—"]
        ]) + body +
          noteSec("四、", "年度重點與建議", "year") +
          signBlock();
      }

      /* ==================== 自訂區間 ==================== */
      const incCats = agg.incomeByCat || [];
      const expCats = agg.expenseByCat || [];
      const incPts = incCats.reduce(function (a, r) { return a + r.amount; }, 0);
      const body =
        sec("一、", "區間收支彙總", stats([
          { k: "收入合計", v: agg.totalIncome, cls: "income" },
          { k: "支出合計", v: agg.totalExpense, cls: "expense" },
          { k: "收支淨額", v: agg.net },
          { k: "銀行期末餘額", v: agg.bankBalance }
        ]), from + " ～ " + to) +
        sec("二、", "收入類別統計", tableHtml(
          ["類別", "金額(元)", "占比"],
          incCats.map(function (r) { return ["<td>" + esc(r.category) + "</td>", moneyCell(r.amount), ctr(pct(r.amount, incPts))]; }),
          ["<td>收入合計</td>", moneyCell(incPts), ctr("100%")]
        )) +
        sec("三、", "支出類別統計", tableHtml(
          ["類別", "金額(元)", "占比"],
          expCats.map(function (r) { return ["<td>" + esc(r.category) + "</td>", moneyCell(r.amount), ctr(pct(r.amount, agg.totalExpense))]; }),
          ["<td>支出合計</td>", moneyCell(agg.totalExpense), ctr("100%")]
        ));
      return head + titleBar + kv([
        ["社區名稱", cfg.communityName || "—"],
        ["統計期間", (from || "全部") + " ～ " + (to || "全部")],
        ["製表人", cfg.exportedBy || "—"],
        ["複核", "—"]
      ]) + body + signBlock();
    },

    /** 收入／支出明細清單：單純明細項目（列印／PDF 用 HTML） */
    buildDetailPrintHtml: function (opts) {
      const cfg = opts || {};
      const isExpense = cfg.kind === "expense";
      const title = isExpense ? "支出明細" : "收入明細";
      const moneyColor = isExpense ? "#b91c1c" : "#15803d";
      const rows = Array.isArray(cfg.rows) ? cfg.rows : [];
      const communityText = esc(cfg.communityName || "—");
      const stamp = nowStamp();
      const from = String(cfg.from || "");
      const to = String(cfg.to || "");
      const rangeLabel = (from || to) ? ((from || "全部") + " ～ " + (to || "全部")) : "全部期間";
      const total = rows.reduce(function (a, r) { return a + toNum(r.amount, 0); }, 0);
      const hdr = Export.resolvePdfHeader(cfg.pdfHeader);
      const formNo = [hdr.companyCode, hdr.communityCode,
        hdr.detailFormCodes[isExpense ? "expense" : "income"] || (isExpense ? "EX" : "IN"),
        stamp.slice(0, 10).replace(/-/g, "")].filter(Boolean).join("-");
      const headers = ["日期", "單號", "戶號", "對象", "收款方式", "金額(元)", "操作員姓名"];
      const bodyRows = rows.map(function (r) {
        return "<tr>" +
          "<td>" + esc(r.date || "") + "</td>" +
          "<td>" + esc(r.receiptNo || "") + "</td>" +
          "<td>" + esc(r.unit || "") + "</td>" +
          "<td>" + esc(r.target || "") + "</td>" +
          "<td>" + esc(r.method || "") + "</td>" +
          '<td class="num" style="color:' + moneyColor + ';">' + fmtMoney(r.amount) + "</td>" +
          "<td>" + esc(r.operator || "") + "</td>" +
          "</tr>";
      }).join("");
      const emptyRow = '<tr><td colspan="' + headers.length + '" class="ctr" style="color:#6b7280;">無資料</td></tr>';
      const table = '<table><thead><tr>' +
        headers.map(function (h) { return "<th>" + esc(h) + "</th>"; }).join("") +
        '</tr></thead><tbody>' + (bodyRows || emptyRow) + "</tbody>" +
        "<tfoot><tr><td colspan=\"5\">合計</td>" +
        '<td class="num">' + fmtMoney(total) + "</td><td></td></tr></tfoot></table>";
      const kv = function (items) {
        return '<div class="kv">' + items.map(function (r) {
          return '<div class="row"><div class="k">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + '</div></div>';
        }).join("") + "</div>";
      };
      const markLines = splitTwoLines(cfg.communityName);
      const logoHtml = hdr.logo
        ? '<img src="' + esc(hdr.logo) + '" style="width:40px;height:40px;object-fit:contain;border-radius:8px;" alt="LOGO"/>'
        : '<div class="mark">' + esc(markLines[0]) + '<br>' + esc(markLines[1]) + '</div>';
      return '<div class="doc-head">' +
        '<div class="brand">' + logoHtml +
        '<div class="nm">' + communityText + '<small>' + esc(hdr.subtitle) + '</small></div></div>' +
        '<div class="doc-meta">表單編號：<b>' + esc(formNo) + '</b><br>' +
        '匯出人：' + esc(cfg.exportedBy || "—") + '<br>列印時間：' + esc(stamp) + '</div></div>' +
        '<div class="title"><h1>' + communityText + '　' + esc(title) + '</h1>' +
        '<div class="sub">查詢期間：' + esc(rangeLabel) + '　幣別：新台幣（元）</div></div>' +
        kv([
          ["社區名稱", cfg.communityName || "—"],
          ["查詢期間", rangeLabel],
          ["類別", cfg.categoryLabel || "全部類別"],
          ["對象", cfg.targetLabel || "全部對象"],
          ["筆數", rows.length + " 筆"],
          ["合計金額", fmtMoney(total) + " 元"]
        ]) +
        '<div class="sec"><h2>明細清單<span class="n">' + rows.length + " 筆</span></h2>" + table + "</div>";
    },

    /** 收入／支出明細清單：下載 PDF */
    detailToPdf: function (opts) {
      const cfg = opts || {};
      const isExpense = cfg.kind === "expense";
      const rng = [String(cfg.from || ""), String(cfg.to || "")].filter(Boolean).join("_") || "全部";
      const filename = sanitizeFilename(cfg.communityName) + "_財報系統_" +
        (isExpense ? "支出明細" : "收入明細") + "_" + rng + ".pdf";
      return Export.exportPdfFromHtml(Export.buildDetailPrintHtml(cfg), filename, {
        exportedBy: cfg.exportedBy || "",
        watermark: cfg.watermark || cfg.communityName || ""
      });
    },

    /** 欠費明細清單：列印／PDF 共用 HTML（住戶欠費各費用名目明細） */
    buildUnpaidPrintHtml: function (opts) {
      const cfg = opts || {};
      const rows = Array.isArray(cfg.rows) ? cfg.rows : [];
      const cats = Array.isArray(cfg.cats) ? cfg.cats : [];
      const communityText = esc(cfg.communityName || "—");
      const stamp = nowStamp();
      const hdr = Export.resolvePdfHeader(cfg.pdfHeader);
      const formNo = [hdr.companyCode, hdr.communityCode, "OWE",
        stamp.slice(0, 10).replace(/-/g, "")].filter(Boolean).join("-");
      const markLines = splitTwoLines(cfg.communityName);
      const logoHtml = hdr.logo
        ? '<img src="' + esc(hdr.logo) + '" style="width:40px;height:40px;object-fit:contain;border-radius:8px;" alt="LOGO"/>'
        : '<div class="mark">' + esc(markLines[0]) + '<br>' + esc(markLines[1]) + '</div>';
      const monthLabel = String(cfg.mm || "—");
      const bodyRows = rows.map(function (x) {
        return "<tr>" +
          "<td>" + esc(x.unitNo || "—") + "</td>" +
          "<td>" + esc(x.label || "—") + (x.committee ? "（委員）" : "") + "</td>" +
          cats.map(function (c) {
            const a = toNum((x.owe || {})[c], 0);
            return '<td class="num">' + (a ? fmtMoney(a) : "—") + "</td>";
          }).join("") +
          '<td class="num neg" style="font-weight:900;">' + fmtMoney(x.total) + "</td>" +
          "</tr>";
      }).join("");
      const emptyRow = '<tr><td colspan="' + (cats.length + 3) + '" class="ctr" style="color:#6b7280;">無欠費資料</td></tr>';
      const table = '<table><thead><tr><th>編號</th><th>住戶</th>' +
        cats.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
        '<th class="num">合計</th></tr></thead><tbody>' + (bodyRows || emptyRow) + "</tbody>" +
        (rows.length
          ? "<tfoot><tr><td colspan=\"2\">合計（" + rows.length + " 戶）</td>" +
            cats.map(function (c) { return '<td class="num">' + fmtMoney((cfg.catTotals || {})[c]) + "</td>"; }).join("") +
            '<td class="num neg">' + fmtMoney(cfg.grandTotal) + "</td></tr></tfoot>"
          : "") +
        "</table>";
      const kv = '<div class="kv">' + [
        ["社區名稱", cfg.communityName || "—"],
        ["資料月份", monthLabel],
        ["篩選條件", cfg.filterLabel || "全部住戶"],
        ["欠費戶數", rows.length + " 戶"],
        ["欠費合計", fmtMoney(cfg.grandTotal) + " 元"],
        ["其中當月未繳", fmtMoney(cfg.grandMonth) + " 元"]
      ].map(function (r) {
        return '<div class="row"><div class="k">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + "</div></div>";
      }).join("") + "</div>";
      return '<div class="doc-head">' +
        '<div class="brand">' + logoHtml +
        '<div class="nm">' + communityText + '<small>' + esc(hdr.subtitle) + '</small></div></div>' +
        '<div class="doc-meta">表單編號：<b>' + esc(formNo) + '</b><br>' +
        '匯出人：' + esc(cfg.exportedBy || "—") + '<br>列印時間：' + esc(stamp) + '</div></div>' +
        '<div class="title"><h1>' + communityText + '　欠費明細</h1>' +
        '<div class="sub">資料月份：' + esc(monthLabel) + '　幣別：新台幣（元）</div></div>' +
        kv +
        '<div class="sec"><h2>欠費清單<span class="n">' + rows.length + " 筆</span></h2>" + table + "</div>";
    },

    /** 欠費明細清單：下載 PDF */
    unpaidToPdf: function (opts) {
      const cfg = opts || {};
      const filename = sanitizeFilename(cfg.communityName) + "_財報系統_欠費明細_" +
        sanitize(String(cfg.mm || "")) + ".pdf";
      return Export.exportPdfFromHtml(Export.buildUnpaidPrintHtml(cfg), filename, {
        exportedBy: cfg.exportedBy || "",
        watermark: cfg.watermark || cfg.communityName || ""
      });
    },

    /** 管理費／各費用名目清單：依「每頁筆數」切頁，回傳各頁 A4 直式 HTML（每頁皆有頁首＋欄位標題＋頁尾） */
    buildFeeSheetPages: function (opts) {
      const cfg = opts || {};
      /* 每頁筆數：toNum 對於 undefined 會回傳 0（Number("")===0），故以 || 30 補回預設值 */
      const perPage = Math.max(1, Math.floor(toNum(cfg.perPage, 0)) || 30);
      const hdr = Export.resolvePdfHeader(cfg.pdfHeader);
      const stamp = nowStamp();
      const communityText = esc(cfg.communityName || "—");
      const monthLabel = String(cfg.month || "");
      const title = String(cfg.title || "住戶費用清單");
      const subTab = String(cfg.subTabLabel || "");
      const formNo = [hdr.companyCode, hdr.communityCode, hdr.feeFormCode || "FEE",
        stamp.slice(0, 10).replace(/-/g, "")].filter(Boolean).join("-");
      const markLines = splitTwoLines(cfg.communityName);
      const logoHtml = hdr.logo
        ? '<img src="' + esc(hdr.logo) + '" style="width:40px;height:40px;object-fit:contain;border-radius:8px;" alt="LOGO"/>'
        : '<div class="mark">' + esc(markLines[0]) + '<br>' + esc(markLines[1]) + '</div>';
      /* 每頁重複的頁首：文件抬頭＋報表標題列 */
      const head = '<div class="doc-head">' +
        '<div class="brand">' + logoHtml +
        '<div class="nm">' + communityText + '<small>' + esc(hdr.subtitle) + '</small></div></div>' +
        '<div class="doc-meta">表單編號：<b>' + esc(formNo) + '</b><br>' +
        '匯出人：' + esc(cfg.exportedBy || "—") + '<br>列印時間：' + esc(stamp) + '</div></div>' +
        '<div class="title"><h1>' + communityText + '　' + esc(title) + '</h1>' +
        '<div class="sub">' + (subTab ? ("子分頁：" + esc(subTab) + "　") : "") +
        '資料月份：' + esc(monthLabel || "—") + '　幣別：新台幣（元）</div></div>';

      /* 依模式準備：欄位數、欄位標題列、資料列、摘要資訊（kv）與合計列（置於最後一頁） */
      let cols;
      let headRow;
      let rowList;
      let kvItems;
      let secTitle;
      let footRow;
      if (cfg.mode === "overview") {
        const cats = Array.isArray(cfg.cats) ? cfg.cats : [];
        const list = Array.isArray(cfg.residents) ? cfg.residents : [];
        cols = cats.length + 3;
        headRow = "<tr><th>編號</th><th>住戶</th>" +
          cats.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
          '<th class="num">合計</th></tr>';
        rowList = list.map(function (x) {
          return "<tr><td>" + esc(x.unitNo || "—") + "</td>" +
            "<td>" + esc(x.label || "") + (x.committee ? "（委員）" : "") + "</td>" +
            cats.map(function (c) {
              const a = toNum((x.amounts || {})[c], 0);
              return '<td class="num">' + (a ? fmtMoney(a) : "—") + "</td>";
            }).join("") +
            '<td class="num" style="font-weight:900;color:#15803d;">' + (x.total ? fmtMoney(x.total) : "—") + "</td></tr>";
        });
        kvItems = [
          ["社區名稱", cfg.communityName || "—"],
          ["子分頁", subTab || "總覽"],
          ["資料月份", monthLabel || "—"],
          ["住戶數", list.length + " 戶"],
          ["費用名目數", cats.length + " 項"],
          ["每月應收合計", fmtMoney(cfg.grandTotal) + " 元"]
        ];
        secTitle = "各住戶費用明細";
        footRow = '<tr><td colspan="2">合計（' + list.length + " 戶）</td>" +
          cats.map(function (c) { return '<td class="num">' + fmtMoney((cfg.catTotals || {})[c]) + "</td>"; }).join("") +
          '<td class="num" style="color:#15803d;">' + fmtMoney(cfg.grandTotal) + "</td></tr>";
      } else {
        const list = Array.isArray(cfg.rows) ? cfg.rows : [];
        const amountLabel = String(cfg.amountLabel || "金額");
        const showParking = Boolean(cfg.showParking);
        cols = 7 + (showParking ? 1 : 0);
        headRow = "<tr><th>編號</th><th>戶號</th><th>姓名</th>" +
          '<th class="num">' + esc(amountLabel) + "</th><th>開始月份</th>" +
          '<th class="num">本月已繳</th>' + (showParking ? "<th>車位編號</th>" : "") + "<th>備註</th></tr>";
        rowList = list.map(function (x) {
          return "<tr>" +
            "<td>" + esc(x.unitNo || "—") + "</td>" +
            "<td>" + esc(x.unit || "—") + "</td>" +
            "<td>" + esc(x.name || "—") + (x.committee ? "（委員）" : "") + "</td>" +
            '<td class="num">' + (x.amount ? fmtMoney(x.amount) : "未設定") + "</td>" +
            "<td>" + esc(x.startMonth || "—") + "</td>" +
            '<td class="num" style="color:#15803d;">' + (x.got ? fmtMoney(x.got) : "—") + "</td>" +
            (showParking ? "<td>" + esc(x.parking || "—") + "</td>" : "") +
            "<td>" + esc(x.note || "—") + "</td>" +
            "</tr>";
        });
        kvItems = [
          ["社區名稱", cfg.communityName || "—"],
          ["子分頁", subTab || "—"],
          ["資料月份", monthLabel || "—"],
          ["戶數", list.length + " 戶"],
          ["已設定戶數", String(cfg.setCount || 0)],
          ["應收合計", fmtMoney(cfg.total) + " 元"]
        ];
        secTitle = amountLabel + "清單";
        footRow = '<tr><td colspan="3">合計（' + list.length + ' 戶）</td>' +
          '<td class="num">' + fmtMoney(cfg.total) + '</td><td></td>' +
          '<td class="num" style="color:#15803d;">' + fmtMoney(cfg.collected) + '</td>' +
          (showParking ? "<td></td>" : "") + "<td></td></tr>";
      }

      const kv = '<div class="kv">' + kvItems.map(function (r) {
        return '<div class="row"><div class="k">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + '</div></div>';
      }).join("") + "</div>";

      const totalRows = rowList.length;
      const pageCount = Math.max(1, Math.ceil(totalRows / perPage));
      const pages = [];
      for (let p = 0; p < pageCount; p++) {
        const slice = rowList.slice(p * perPage, p * perPage + perPage);
        const isLast = p === pageCount - 1;
        const bodyHtml = slice.length
          ? slice.join("")
          : '<tr><td colspan="' + cols + '" class="ctr" style="color:#6b7280;">無資料</td></tr>';
        const table = "<table><thead>" + headRow + "</thead><tbody>" + bodyHtml + "</tbody>" +
          (isLast && totalRows ? "<tfoot>" + footRow + "</tfoot>" : "") + "</table>";
        const sec = '<div class="sec"><h2>' + esc(secTitle) +
          '<span class="n">本頁 ' + slice.length + " 筆</span></h2>" + table + "</div>";
        const foot = '<div class="ff-foot"><span>第 ' + (p + 1) + " / " + pageCount + ' 頁</span>' +
          "<span>列印時間：" + esc(stamp) + "</span></div>";
        pages.push(head + kv + sec + foot);
      }
      return pages;
    },

    /** 管理費／各費用名目子分頁：下載 PDF（A4 直式、每頁 30 筆、每頁皆有頁首／頁尾、含預覽） */
    feeSheetToPdf: function (opts) {
      const cfg = opts || {};
      const filename = sanitizeFilename(cfg.communityName) + "_財報系統_" +
        sanitize(String(cfg.subTabLabel || "住戶費用")) + ".pdf";
      return Export.exportPdfPagedHtml(Export.buildFeeSheetPages(cfg), filename, {
        exportedBy: cfg.exportedBy || "",
        watermark: cfg.watermark || cfg.communityName || ""
      });
    },

    /** 將指定 HTML 內容繪製成 A4 PDF 並開啟預覽（自動加註頁碼、匯出人／時間與浮水印） */
    exportPdfFromHtml: async function (innerHtml, filename, opts) {
      const cfg = opts || {};
      const h2c = window.html2canvas;
      const printEl = document.createElement("div");
      printEl.className = "fin-print";
      printEl.innerHTML = innerHtml;
      document.body.appendChild(printEl);
      try {
        if (!h2c) throw new Error("html2canvas 未載入");
        const canvas = await h2c(printEl, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
        const imgData = canvas.toDataURL("image/jpeg", 0.92);
        const mod = await import("https://esm.sh/jspdf@2.5.1");
        const JsPDF = mod && (mod.jsPDF || mod.default);
        if (!JsPDF) throw new Error("jsPDF 載入失敗");
        const pdf = new JsPDF({ orientation: "p", unit: "mm", format: "a4" });
        const pageW = pdf.internal.pageSize.getWidth();
        const pageH = pdf.internal.pageSize.getHeight();
        const imgW = pageW;
        const rawH = (canvas.height * imgW) / canvas.width;
        const ratio = canvas.height / canvas.width;
        /* 分頁：內容僅略微超出時等比縮小至整頁，避免最後一頁只印出一小條 */
        let pages = Math.max(1, Math.ceil(rawH / pageH - 0.001));
        let drawW = imgW;
        let drawH = rawH;
        if (pages > 1 && rawH - (pages - 1) * pageH < pageH * 0.5) {
          pages -= 1;
          drawH = pages * pageH - 2;
          drawW = drawH / ratio;
          if (drawW > pageW) { drawW = pageW; drawH = drawW * ratio; }
        }
        const offsetX = (pageW - drawW) / 2;
        /* 浮水印（社區名稱）：繪成與頁面等比的透明圖片，置中蓋印於每一頁 A4 正中央 */
        let wmImg = "";
        const mark = String(cfg.watermark || "").trim();
        if (mark) {
          const SCALE = 3;
          const cv = document.createElement("canvas");
          cv.width = Math.round(pageW * SCALE);
          cv.height = Math.round(pageH * SCALE);
          const g = cv.getContext("2d");
          g.translate(cv.width / 2, cv.height / 2);
          g.rotate((-28 * Math.PI) / 180);
          g.font = "900 " + Math.round(cv.width * 0.09) + "px 'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
          if ("letterSpacing" in g) g.letterSpacing = Math.round(cv.width * 0.017) + "px";
          g.fillStyle = "rgba(15,23,42,0.06)";
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText(mark, 0, 0);
          wmImg = cv.toDataURL("image/png");
        }
        for (let p = 0; p < pages; p++) {
          if (p > 0) pdf.addPage();
          pdf.addImage(imgData, "JPEG", offsetX, -p * pageH, drawW, drawH);
          if (wmImg) pdf.addImage(wmImg, "PNG", 0, 0, pageW, pageH);
        }
        const dataUri = pdf.output("datauristring");
        if (typeof window.openPdfViewer === "function") {
          window.openPdfViewer(dataUri, filename);
        } else {
          Export.downloadDataUrl(dataUri, filename);
        }
        return true;
      } catch (e) {
        console.warn("[finance] pdf export failed", e);
        Export.printFallback(printEl);
        return false;
      } finally {
        if (printEl.parentNode) printEl.parentNode.removeChild(printEl);
      }
    },

    /**
     * 逐頁繪製成 A4 直式 PDF：每一頁 HTML 各自渲染為獨立 A4（每頁皆有頁首／頁尾），
     * 內容過高時等比縮小以完整放入單頁，並加註浮水印後開啟預覽。
     */
    exportPdfPagedHtml: async function (pages, filename, opts) {
      const cfg = opts || {};
      const list = Array.isArray(pages) ? pages : [];
      const h2c = window.html2canvas;
      const printEl = document.createElement("div");
      printEl.className = "fin-print";
      try {
        if (!h2c) throw new Error("html2canvas 未載入");
        const mod = await import("https://esm.sh/jspdf@2.5.1");
        const JsPDF = mod && (mod.jsPDF || mod.default);
        if (!JsPDF) throw new Error("jsPDF 載入失敗");
        const pdf = new JsPDF({ orientation: "p", unit: "mm", format: "a4" });
        const pageW = pdf.internal.pageSize.getWidth();
        const pageH = pdf.internal.pageSize.getHeight();
        /* 浮水印（社區名稱）：與 exportPdfFromHtml 相同畫法，逐頁蓋印 */
        let wmImg = "";
        const mark = String(cfg.watermark || "").trim();
        if (mark) {
          const SCALE = 3;
          const cv = document.createElement("canvas");
          cv.width = Math.round(pageW * SCALE);
          cv.height = Math.round(pageH * SCALE);
          const g = cv.getContext("2d");
          g.translate(cv.width / 2, cv.height / 2);
          g.rotate((-28 * Math.PI) / 180);
          g.font = "900 " + Math.round(cv.width * 0.09) + "px 'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
          if ("letterSpacing" in g) g.letterSpacing = Math.round(cv.width * 0.017) + "px";
          g.fillStyle = "rgba(15,23,42,0.06)";
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText(mark, 0, 0);
          wmImg = cv.toDataURL("image/png");
        }
        let first = true;
        for (let i = 0; i < list.length; i++) {
          const el = document.createElement("div");
          el.className = "fin-print";
          el.innerHTML = list[i];
          document.body.appendChild(el);
          try {
            const canvas = await h2c(el, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
            const imgData = canvas.toDataURL("image/jpeg", 0.92);
            const ratio = canvas.height / canvas.width;
            let drawW = pageW;
            let drawH = pageW * ratio;
            if (drawH > pageH) { drawH = pageH; drawW = pageH / ratio; }
            const offsetX = (pageW - drawW) / 2;
            const offsetY = (pageH - drawH) / 2;
            if (!first) pdf.addPage();
            first = false;
            pdf.addImage(imgData, "JPEG", offsetX, offsetY, drawW, drawH);
            if (wmImg) pdf.addImage(wmImg, "PNG", 0, 0, pageW, pageH);
          } finally {
            if (el.parentNode) el.parentNode.removeChild(el);
          }
        }
        if (first) pdf.addPage();
        const dataUri = pdf.output("datauristring");
        if (typeof window.openPdfViewer === "function") {
          window.openPdfViewer(dataUri, filename);
        } else {
          Export.downloadDataUrl(dataUri, filename);
        }
        return true;
      } catch (e) {
        console.warn("[finance] paged pdf export failed", e);
        printEl.innerHTML = list.join("");
        Export.printFallback(printEl);
        return false;
      } finally {
        if (printEl.parentNode) printEl.parentNode.removeChild(printEl);
      }
    },

    toPdf: function (opts) {
      const cfg = opts || {};
      const filename = sanitizeFilename(cfg.communityName) + "_財報系統_" +
        sanitize(cfg.rangeLabel || "全部") + "_" + (cfg.agg && cfg.agg.from ? cfg.agg.from : "全部") + ".pdf";
      return Export.exportPdfFromHtml(Export.buildPrintHtml(cfg), filename, {
        exportedBy: cfg.exportedBy || "",
        watermark: cfg.watermark || cfg.communityName || ""
      });
    },

    /** 年度預算表：列印／PDF 用 HTML */
    buildBudgetPrintHtml: function (opts) {
      const cfg = opts || {};
      const year = String(cfg.year || "").trim();
      const rows = Array.isArray(cfg.rows) ? cfg.rows : [];
      const income = rows.filter(function (r) { return r.kind !== "expense"; });
      const expense = rows.filter(function (r) { return r.kind === "expense"; });
      const sum = function (list) {
        return list.reduce(function (a, r) { return a + toNum(r.amount, 0); }, 0);
      };
      const bodyRows = function (list) {
        if (!list.length) return '<tr><td colspan="2" style="text-align:center;color:#6b7280;">無資料</td></tr>';
        return list.map(function (r) {
          return "<tr><td>" + esc(r.category) + "</td><td>" + fmtMoney(r.amount) + "</td></tr>";
        }).join("");
      };
      const incomeTotal = sum(income);
      const expenseTotal = sum(expense);
      const net = incomeTotal - expenseTotal;
      return '<div class="hdr"><span class="community">' + esc(cfg.communityName || "—") +
        '</span><h1>' + esc(year + " 年度預算表") + '</h1></div>' +
        '<div class="meta">年度：' + esc(year) + "｜產製時間：" + esc(nowStamp()) + "</div>" +
        "<h2>收入預算</h2>" +
        "<table><tr><th>科目</th><th>預算金額</th></tr>" + bodyRows(income) +
        '<tr><th>收入合計</th><th>' + fmtMoney(incomeTotal) + "</th></tr></table>" +
        "<h2>支出預算</h2>" +
        "<table><tr><th>科目</th><th>預算金額</th></tr>" + bodyRows(expense) +
        '<tr><th>支出合計</th><th>' + fmtMoney(expenseTotal) + "</th></tr></table>" +
        "<h2>收支結餘</h2>" +
        "<table><tr><th>收入合計</th><th>支出合計</th><th>結餘</th></tr><tr><td>" +
        fmtMoney(incomeTotal) + "</td><td>" + fmtMoney(expenseTotal) + "</td><td>" + fmtMoney(net) + "</td></tr></table>";
    },

    /** 年度預算表：匯出 Excel */
    budgetToExcel: function (opts) {
      const cfg = opts || {};
      const XLSX = window.XLSX;
      if (!XLSX) {
        toast("Excel 元件尚未載入，請稍後再試", true);
        return false;
      }
      const year = String(cfg.year || "").trim();
      const rows = (Array.isArray(cfg.rows) ? cfg.rows : []).map(function (r) {
        return {
          "類型": r.kind === "expense" ? "支出" : "收入",
          "科目": r.category,
          "預算金額": toNum(r.amount, 0)
        };
      });
      const sum = function (kind) {
        return (Array.isArray(cfg.rows) ? cfg.rows : []).reduce(function (a, r) {
          const hit = kind === "expense" ? r.kind === "expense" : r.kind !== "expense";
          return hit ? a + toNum(r.amount, 0) : a;
        }, 0);
      };
      const incomeTotal = sum("income");
      const expenseTotal = sum("expense");
      rows.push({ "類型": "", "科目": "收入合計", "預算金額": incomeTotal });
      rows.push({ "類型": "", "科目": "支出合計", "預算金額": expenseTotal });
      rows.push({ "類型": "", "科目": "收支結餘", "預算金額": incomeTotal - expenseTotal });
      try {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows, { header: ["類型", "科目", "預算金額"] }), year + "年度預算");
        XLSX.writeFile(wb, sanitizeFilename(cfg.communityName) + "_年度預算_" + sanitize(year) + "_" + todayStr() + ".xlsx");
        return true;
      } catch (e) {
        console.warn("[finance] budget excel export failed", e);
        toast("匯出失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
        return false;
      }
    },

    /** 年度預算表：下載 PDF */
    budgetToPdf: function (opts) {
      const cfg = opts || {};
      const filename = sanitizeFilename(cfg.communityName) + "_年度預算_" + sanitize(String(cfg.year || "")) + "_" + todayStr() + ".pdf";
      return Export.exportPdfFromHtml(Export.buildBudgetPrintHtml(cfg), filename, {
        exportedBy: cfg.exportedBy || "",
        watermark: cfg.watermark || cfg.communityName || ""
      });
    },

    /**
     * 資料備份：彙整所選年度的完整財務資料
     * （收支明細、帳本紀錄、帳本、管理費設定、年度預算、催收通知、稽核紀錄與參數設定）
     */
    buildBackup: function (opts) {
      const cfg = opts || {};
      const year = String(cfg.year || "").trim();
      const inYear = function (v) { return !year || String(v || "").slice(0, 4) === year; };
      const txList = (Array.isArray(cfg.txList) ? cfg.txList : []).filter(function (t) { return inYear(t.date); });
      const bankList = (Array.isArray(cfg.bankList) ? cfg.bankList : []).filter(function (b) { return inYear(b.date); });
      const notices = (Array.isArray(cfg.notices) ? cfg.notices : []).filter(function (n) { return inYear(n.issuedAt || n.notifiedAt); });
      const audits = (Array.isArray(cfg.audits) ? cfg.audits : []).filter(function (a) { return inYear(a.at); });
      const budgets = (Array.isArray(cfg.budgets) ? cfg.budgets : []).filter(function (b) { return inYear(b.year); });
      return {
        meta: {
          communityName: String(cfg.communityName || ""),
          year: year,
          exportedAt: nowStamp(),
          exportedBy: String((cfg.exportedBy || ""))
        },
        txList: txList,
        bankList: bankList,
        books: Array.isArray(cfg.books) ? cfg.books : [],
        fees: Array.isArray(cfg.fees) ? cfg.fees : [],
        feeExtras: Array.isArray(cfg.feeExtras) ? cfg.feeExtras : [],
        budgets: budgets,
        notices: notices,
        audits: audits,
        config: cfg.config || {}
      };
    },

    /** 資料備份（Excel 多工作表） */
    backupToExcel: function (opts) {
      const XLSX = window.XLSX;
      if (!XLSX) {
        toast("Excel 元件尚未載入，請稍後再試", true);
        return false;
      }
      const bk = Export.buildBackup(opts);
      const txRows = function (kind) {
        return bk.txList.filter(function (t) { return (kind === "expense" ? t.kind === "expense" : t.kind !== "expense"); })
          .map(function (t) {
            return {
              "日期": t.date || "",
              "沖銷月份": (t.months || []).join("、"),
              "類別": t.category || "",
              "對象": t.target || "",
              "金額": toNum(t.amount, 0),
              "收款方式": t.method || "",
              "單據編號": t.receiptNo || "",
              "有單據附件": t.receiptImg ? "有" : "",
              "備註": t.note || "",
              "建立人": t.createdBy || "",
              "建立時間": t.createdAt || "",
              "最後修改人": t.updatedBy || "",
              "最後修改時間": t.updatedAt || ""
            };
          });
      };
      const bankRows = bk.bankList.map(function (b) {
        return {
          "日期": b.date || "", "帳本": b.bookName || "", "摘要": b.summary || "",
          "存入": toNum(b.deposit, 0), "提出": toNum(b.withdraw, 0), "餘額": toNum(b.balance, 0), "備註": b.note || ""
        };
      });
      const bookRows = bk.books.map(function (b) {
        return { "帳本": b.name || "", "類型": b.type || "", "期初餘額": toNum(b.openingBalance, 0), "備註": b.note || "" };
      });
      const feeRows = bk.fees.map(function (f) {
        return { "戶號": f.unit || "", "姓名": f.name || "", "每月管理費": toNum(f.amount, 0), "開始月份": f.startMonth || "", "備註": f.note || "" };
      });
      const feeExtraRows = [];
      (bk.feeExtras || []).forEach(function (r) {
        (r.items || []).forEach(function (it) {
          feeExtraRows.push({
            "戶號": r.unit || "", "姓名": r.name || "", "費用名目": it.category || "",
            "每月金額": toNum(it.amount, 0), "開始月份": it.startMonth || "", "備註": it.note || ""
          });
        });
      });
      const budgetRows = [];
      bk.budgets.forEach(function (b) {
        (b.items || []).forEach(function (it) {
          budgetRows.push({ "年度": b.year || "", "類型": it.kind === "expense" ? "支出" : "收入", "科目": it.category || "", "預算金額": toNum(it.amount, 0) });
        });
      });
      const noticeRows = bk.notices.map(function (n) {
        return {
          "戶號": n.unit || "", "姓名": n.name || "", "發文日": n.issuedAt || "", "繳納期限": n.deadline || "",
          "欠繳月數": (n.months || []).length, "尚欠合計": toNum(n.totalOwe, 0),
          "已發送管道": (n.channels || []).join("、"), "最近通知": n.notifiedAt || ""
        };
      });
      const auditRows = bk.audits.map(function (a) {
        return { "動作": a.action || "", "內容": a.summary || "", "原因": a.reason || "", "人員": a.by || "", "時間": a.at || "" };
      });
      const cfgRows = [
        { "項目": "社區", "值": bk.meta.communityName },
        { "項目": "備份年度", "值": bk.meta.year },
        { "項目": "匯出時間", "值": bk.meta.exportedAt },
        { "項目": "財報系統功能啟用日期", "值": String((bk.config && bk.config.enableDate) || "") },
        { "項目": "收入類別", "值": ((bk.config && bk.config.incomeCategories) || []).join("、") },
        { "項目": "支出類別", "值": ((bk.config && bk.config.expenseCategories) || []).join("、") },
        { "項目": "帳本類型", "值": ((bk.config && bk.config.bookTypes) || []).join("、") },
        { "項目": "其他費用名目", "值": ((bk.config && bk.config.feeCategories) || []).join("、") },
        { "項目": "催收通知標題", "值": String(((bk.config && bk.config.notice) || {}).docTitle || "") },
        { "項目": "催收繳納期限（天）", "值": String(((bk.config && bk.config.notice) || {}).dueDays || "") }
      ];
      try {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cfgRows, { header: ["項目", "值"] }), "備份說明");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txRows("income"), { header: ["日期", "沖銷月份", "類別", "對象", "金額", "收款方式", "單據編號", "有單據附件", "備註", "建立人", "建立時間", "最後修改人", "最後修改時間"] }), "收入明細");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(txRows("expense"), { header: ["日期", "沖銷月份", "類別", "對象", "金額", "收款方式", "單據編號", "有單據附件", "備註", "建立人", "建立時間", "最後修改人", "最後修改時間"] }), "支出明細");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bankRows, { header: ["日期", "帳本", "摘要", "存入", "提出", "餘額", "備註"] }), "銀行明細");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bookRows, { header: ["帳本", "類型", "期初餘額", "備註"] }), "帳本");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(feeRows, { header: ["戶號", "姓名", "每月管理費", "開始月份", "備註"] }), "管理費設定");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(feeExtraRows, { header: ["戶號", "姓名", "費用名目", "每月金額", "開始月份", "備註"] }), "其他費用");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(budgetRows, { header: ["年度", "類型", "科目", "預算金額"] }), "年度預算");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(noticeRows, { header: ["戶號", "姓名", "發文日", "繳納期限", "欠繳月數", "尚欠合計", "已發送管道", "最近通知"] }), "催收通知");
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(auditRows, { header: ["動作", "內容", "原因", "人員", "時間"] }), "稽核紀錄");
        XLSX.writeFile(wb, sanitizeFilename(bk.meta.communityName) + "_財報備份_" + sanitize(bk.meta.year) + "_" + todayStr() + ".xlsx");
        return true;
      } catch (e) {
        console.warn("[finance] backup excel failed", e);
        toast("備份失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
        return false;
      }
    },

    /** 資料備份（JSON 原始資料，保留完整欄位含單據附件） */
    backupToJson: function (opts) {
      const bk = Export.buildBackup(opts);
      try {
        const json = JSON.stringify(bk, null, 2);
        const dataUrl = "data:application/json;charset=utf-8;base64," +
          window.btoa(unescape(encodeURIComponent(json)));
        Export.downloadDataUrl(dataUrl, sanitizeFilename(bk.meta.communityName) + "_財報備份_" + sanitize(bk.meta.year) + "_" + todayStr() + ".json");
        return true;
      } catch (e) {
        console.warn("[finance] backup json failed", e);
        toast("備份失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
        return false;
      }
    },

    /** 以隱藏 iframe 呼叫列印（避免被瀏覽器彈窗阻擋） */
    printNode: function (node) {
      return new Promise(function (resolve) {
        try {
          const frame = document.createElement("iframe");
          frame.setAttribute("aria-hidden", "true");
          frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
          document.body.appendChild(frame);
          const doc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
          if (!doc) throw new Error("無法建立列印文件");
          doc.open();
          doc.write('<html><head><meta charset="utf-8"><title>年度預算表</title><style>' +
            "@page{size:A4;margin:12mm;}" +
            'body{margin:0;font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;color:#111827;}' +
            ".fin-print{position:static!important;left:auto!important;width:auto!important;padding:0!important;}" +
            ".fin-print .hdr{display:flex;align-items:baseline;gap:12px;margin:0 0 6px;}" +
            ".fin-print .hdr .community{font-size:22px;font-weight:700;}" +
            ".fin-print h1{font-size:22px;margin:0;}" +
            ".fin-print .meta{font-size:12px;color:#4b5563;margin-bottom:14px;}" +
            ".fin-print table{width:100%;border-collapse:collapse;margin-bottom:16px;font-size:12px;}" +
            ".fin-print th,.fin-print td{border:1px solid #d1d5db;padding:6px 8px;text-align:left;}" +
            ".fin-print th{background:#f3f4f6;}" +
            ".fin-print h2{font-size:15px;margin:16px 0 8px;}" +
            "</style></head><body>" + (node ? node.outerHTML : "") + "</body></html>");
          doc.close();
          const win = frame.contentWindow;
          setTimeout(function () {
            try { win.focus(); win.print(); } catch (e) { /* 忽略 */ }
            setTimeout(function () { if (frame.parentNode) frame.parentNode.removeChild(frame); }, 1500);
            resolve(true);
          }, 250);
        } catch (e) {
          console.warn("[finance] print failed", e);
          resolve(false);
        }
      });
    },

    printFallback: function (node) {
      try {
        const w = window.open("", "_blank");
        if (!w) {
          toast("無法開啟列印視窗，請確認瀏覽器允許彈出視窗", true);
          return;
        }
        w.document.write('<html><head><title>財報系統</title><style>' +
          (window.__nwFinPrintCss || "") +
          "@media print{.fin-print{position:relative!important;left:auto!important;width:auto!important;padding:0!important;}button{display:none;}}</style></head><body>" +
          '<button onclick="window.print()" style="padding:8px 16px;margin-bottom:12px;">列印 / 另存 PDF</button>' +
          (node ? node.outerHTML : "") + "</body></html>");
        w.document.close();
      } catch (err) {
        toast("匯出失敗，請稍後再試", true);
      }
    },

    downloadDataUrl: function (dataUrl, filename) {
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = filename;
      document.body.appendChild(a);
      try { a.click(); } catch (e) { /* 忽略 */ }
      setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 500);
    }
  };

  function sanitize(v) {
    return sanitizeFilename(v);
  }

  function iconSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M5 19.5h14" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M7.2 18.8V11.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M12 18.8V8.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M16.8 18.8V13.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>' +
      '<path d="M7.2 10.3 10 7.8l2.6 2.4L16.8 6.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>";
  }

  /** 全螢幕圖示（四角向外） */
  function fsExpandSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M4 9V4h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M20 9V4h-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M4 15v5h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M20 15v5h-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>";
  }

  /** 退出全螢幕圖示（四角向內） */
  function fsExitSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
      '<path d="M9 4v5H4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M15 4v5h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M9 20v-5H4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M15 20v-5h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>";
  }

  /* ------------------------------------------------------------------ */
  /* 期間工具                                                            */
  /* ------------------------------------------------------------------ */

  function ymd(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  /** 將 Firestore Timestamp／數字／字串轉為 YYYY-MM-DD */
  function toDateStr(ts) {
    if (!ts) return "";
    try {
      if (typeof ts.toDate === "function") return ymd(ts.toDate());
      if (typeof ts === "number") return ymd(new Date(ts));
      if (typeof ts === "string") {
        const m = ts.match(/^\d{4}-\d{2}-\d{2}/);
        if (m) return m[0];
        const d = new Date(ts);
        return isNaN(d.getTime()) ? "" : ymd(d);
      }
    } catch (e) { /* 忽略 */ }
    return "";
  }

  /** 昨天：報表僅涵蓋已結束的期間，本日（含）之後不列入 */
  function yesterdayStr() {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return ymd(d);
  }

  function dayRange() {
    const t = yesterdayStr();
    return { from: t, to: t };
  }

  /** 依月份字串（YYYY-MM）位移 n 個月 */
  function shiftMonth(month, delta) {
    const s = String(month || "").trim();
    if (!/^\d{4}-\d{2}$/.test(s)) return todayStr().slice(0, 7);
    const y = Number(s.slice(0, 4));
    const mo = Number(s.slice(5, 7)) - 1 + (delta || 0);
    const d = new Date(y, mo, 1);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }

  /**
   * 已結束的期間選項：日（近 90 天）／月（近 36 個月）／年（近 16 年），皆不含尚未結束的期間；
   * 若提供 minDate（報表啟用日期），早於該日期的期間不列入。
   */
  function periodOptions(kind, minDate) {
    const out = [];
    const min = String(minDate || "").trim();
    if (kind === "day") {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      for (let i = 0; i < 90; i++) {
        const s = ymd(d);
        if (min && s < min) break;
        out.push(s);
        d.setDate(d.getDate() - 1);
      }
      return out;
    }
    if (kind === "month") {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - 1);
      for (let i = 0; i < 36; i++) {
        const s = d.getFullYear() + "-" + pad2(d.getMonth() + 1);
        if (min && s < min.slice(0, 7)) break;
        out.push(s);
        d.setMonth(d.getMonth() - 1);
      }
      return out;
    }
    const y = new Date().getFullYear() - 1;
    for (let i = 0; i < 16; i++) {
      const s = String(y - i);
      if (min && s < min.slice(0, 4)) break;
      out.push(s);
    }
    return out;
  }

  /** 期間選項字串換算為起迄日 */
  function rangeOfPeriod(kind, value) {
    const v = String(value || "");
    if (kind === "month") {
      const y = Number(v.slice(0, 4));
      const m = Number(v.slice(5, 7));
      return { from: v + "-01", to: ymd(new Date(y, m, 0)) };
    }
    if (kind === "year") return { from: v + "-01-01", to: v + "-12-31" };
    return { from: v, to: v };
  }

  /** 起迄日涵蓋的月份清單（YYYY-MM） */
  function monthsOfRange(from, to) {
    const s = String(from || "").slice(0, 7);
    const e = String(to || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(s) || !/^\d{4}-\d{2}$/.test(e) || s > e) return [];
    const out = [];
    let cur = s;
    for (let i = 0; i < 240 && cur <= e; i++) {
      out.push(cur);
      cur = shiftMonth(cur, 1);
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* UI                                                                  */
  /* ------------------------------------------------------------------ */

  const UI = {
    renderAdminPage: function (container, ctx) {
      if (!container) return;
      ensureStyles();

      if (typeof window.__nwFinanceCleanup === "function") {
        try { window.__nwFinanceCleanup(); } catch (e) { /* 忽略 */ }
      }

      const db = getDb();
      const context = ctx || {};
      /* 操作人員姓名：優先使用呼叫端帶入的姓名，其次登入帳號，最後由 users/{uid} 補正為真實姓名 */
      const givenName = String(context.name || "").trim();
      let accountName = "";
      try {
        const fb = window.firebase;
        const u = fb && typeof fb.auth === "function" ? fb.auth().currentUser : null;
        if (u) accountName = String(u.displayName || "").trim() || String(u.email || "").split("@")[0].trim();
      } catch (e) { /* 忽略 */ }
      context.name = givenName || accountName || "管理員";
      const cid = String(context.communityId || "").trim();
      const cName = String(context.communityName || "").trim();

      if (!db) {
        container.innerHTML = '<section class="card"><div class="card-bd"><div class="tag red">Firestore 尚未初始化，請重新整理頁面</div></div></section>';
        return;
      }
      if (!cid || cid === "default") {
        container.innerHTML = '<section class="card"><div class="card-bd"><div class="tag yellow">請先選擇社區</div></div></section>';
        return;
      }

      const role = String(context.role || "viewer").toLowerCase();
      const canWrite = Model.hasPermission(role, "write");
      const canDelete = Model.hasPermission(role, "delete");
      const subnavEl = document.getElementById("subnav");

      const state = {
        tab: "overview",
        /* 全螢幕狀態：切換子分頁或頁內操作重新渲染後仍維持全螢幕，直到再按一次全螢幕按鈕 */
        fullscreen: false,
        loading: true,
        tx: [],
        bank: [],
        books: [],
        fees: [],
        feeExtras: [],
        feeSubTab: "base",
        /* 費用總覽搜尋關鍵字（編號／戶號／姓名），重繪後仍保留 */
        feeQ: "",
        budgets: {},
        activeBookId: "",
        arrearsSort: "owe",
        filters: {
          income: { month: "", category: "", q: "", target: "", from: "", to: "", noBook: false },
          expense: { month: "", category: "", q: "", target: "", from: "", to: "", noBook: false },
          bank: { month: todayStr().slice(0, 7), q: "" },
          unpaid: { q: "", cat: "" }
        },
        report: { preset: "day", from: dayRange().from, to: dayRange().to, notes: {} },
        budgetYear: String(new Date().getFullYear() + 1),
        communityCreatedAt: "",
        communityCode: "",
        config: {
          incomeCategories: DEFAULT_CONFIG.incomeCategories.slice(),
          expenseCategories: DEFAULT_CONFIG.expenseCategories.slice(),
          bookTypes: DEFAULT_CONFIG.bookTypes.slice(),
          feeCategories: [],
          recurring: [],
          notice: Object.assign({}, DEFAULT_CONFIG.notice),
          pdfHeader: Model.normalizePdfHeader(DEFAULT_CONFIG.pdfHeader),
          pdfSigns: DEFAULT_CONFIG.pdfSigns.slice(),
          enableDate: "",
          feeStartMonth: ""
        },
        configUpdatedAt: "",
        residents: [],
        notices: [],
        audits: [],
        unsubTx: null,
        unsubBank: null,
        unsubBooks: null,
        unsubFees: null,
        unsubFeeExtras: null,
        unsubBudgets: null,
        unsubCfg: null,
        unsubCommunity: null,
        unsubResidents: null,
        unsubNotices: null,
        unsubAudits: null,
        spaces: [],
        parkingCats: [],
        feeParkingSel: {},
        parkingMenuEl: null,
        spacePickerEl: null,
        unsubSpaces: null,
        onWinResize: null
      };

      const cleanup = function () {
        if (state.unsubTx) { try { state.unsubTx(); } catch (e) { /* 忽略 */ } state.unsubTx = null; }
        if (state.unsubBank) { try { state.unsubBank(); } catch (e) { /* 忽略 */ } state.unsubBank = null; }
        if (state.unsubBooks) { try { state.unsubBooks(); } catch (e) { /* 忽略 */ } state.unsubBooks = null; }
        if (state.unsubFees) { try { state.unsubFees(); } catch (e) { /* 忽略 */ } state.unsubFees = null; }
        if (state.unsubFeeExtras) { try { state.unsubFeeExtras(); } catch (e) { /* 忽略 */ } state.unsubFeeExtras = null; }
        if (state.unsubBudgets) { try { state.unsubBudgets(); } catch (e) { /* 忽略 */ } state.unsubBudgets = null; }
        if (state.unsubCfg) { try { state.unsubCfg(); } catch (e) { /* 忽略 */ } state.unsubCfg = null; }
        if (state.unsubCommunity) { try { state.unsubCommunity(); } catch (e) { /* 忽略 */ } state.unsubCommunity = null; }
        if (state.unsubResidents) { try { state.unsubResidents(); } catch (e) { /* 忽略 */ } state.unsubResidents = null; }
        if (state.unsubNotices) { try { state.unsubNotices(); } catch (e) { /* 忽略 */ } state.unsubNotices = null; }
        if (state.unsubAudits) { try { state.unsubAudits(); } catch (e) { /* 忽略 */ } state.unsubAudits = null; }
        if (state.unsubSpaces) { try { state.unsubSpaces(); } catch (e) { /* 忽略 */ } state.unsubSpaces = null; }
        if (state.parkingMenuEl && state.parkingMenuEl.parentNode) {
          state.parkingMenuEl.parentNode.removeChild(state.parkingMenuEl);
        }
        state.parkingMenuEl = null;
        if (state.spacePickerEl && state.spacePickerEl.parentNode) {
          state.spacePickerEl.parentNode.removeChild(state.spacePickerEl);
        }
        state.spacePickerEl = null;
        if (state.onWinResize) {
          try { window.removeEventListener("resize", state.onWinResize); } catch (e) { /* 忽略 */ }
          state.onWinResize = null;
        }
      };
      window.__nwFinanceCleanup = cleanup;

      /** 讀取設定值（無自訂資料時退回預設） */
      const cfgList = function (key) {
        const arr = state.config ? state.config[key] : null;
        return Array.isArray(arr) ? arr : (DEFAULT_CONFIG[key] || []).slice();
      };

      /** 報表啟用日期：設定值優先，未設定時採社區帳號創建日期；皆無則回傳空字串（不限制） */
      const enableDate = function () {
        const v = String((state.config && state.config.enableDate) || "").trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
        const c = String(state.communityCreatedAt || "").trim();
        return /^\d{4}-\d{2}-\d{2}$/.test(c) ? c : "";
      };

      /** 設定頁顯示用：實際套用的啟用日期（無設定值時顯示社區創建日期作為預設） */
      const enableDateForInput = function () {
        const v = String((state.config && state.config.enableDate) || "").trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
        return /^\d{4}-\d{2}-\d{2}$/.test(String(state.communityCreatedAt || "")) ? state.communityCreatedAt : "";
      };

      const currentConfig = function () {
        return {
          incomeCategories: cfgList("incomeCategories").slice(),
          expenseCategories: cfgList("expenseCategories").slice(),
          bookTypes: cfgList("bookTypes").slice(),
          incomeTargets: cfgList("incomeTargets").slice(),
          expenseTargets: cfgList("expenseTargets").slice(),
          feeCategories: cfgList("feeCategories").slice(),
          feeParkingSel: Model.normalizeFeeParkingSel(state.config && state.config.feeParkingSel),
          recurring: cfgList("recurring").map(function (it) { return Object.assign({}, it); }),
          notice: Object.assign({}, DEFAULT_CONFIG.notice, (state.config && state.config.notice) || {}),
          pdfHeader: Model.normalizePdfHeader(Object.assign({}, DEFAULT_CONFIG.pdfHeader, (state.config && state.config.pdfHeader) || {})),
          pdfSigns: Model.normalizePdfSigns((state.config && state.config.pdfSigns) || DEFAULT_CONFIG.pdfSigns),
          enableDate: String((state.config && state.config.enableDate) || ""),
          feeStartMonth: String((state.config && state.config.feeStartMonth) || "")
        };
      };

      /* ---------------- 資料訂閱 ---------------- */

      const subscribeTx = function () {
        state.unsubTx = Model.txCol(db, cid).onSnapshot(function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const v = d.data() || {};
            list.push({
              id: d.id,
              kind: v.kind === "expense" ? "expense" : "income",
              date: String(v.date || ""),
              category: String(v.category || ""),
              amount: toNum(v.amount, 0),
              target: String(v.target || ""),
              method: String(v.method || ""),
              bookId: String(v.bookId || ""),
              months: Array.isArray(v.months) ? v.months.map(String) : [],
              receiptNo: String(v.receiptNo || ""),
              receiptImg: String(v.receiptImg || ""),
              note: String(v.note || ""),
              /* 操作軌跡：建立者／最後修改者與異動歷程 */
              createdAt: tsToStr(v.createdAt),
              createdBy: String((v.createdBy && v.createdBy.name) || ""),
              updatedAt: tsToStr(v.updatedAt),
              updatedBy: String((v.updatedBy && v.updatedBy.name) || ""),
              history: Array.isArray(v.history) ? v.history.map(function (h) {
                return {
                  at: String((h && h.at) || ""),
                  by: String((h && h.by) || ""),
                  action: String((h && h.action) || "")
                };
              }) : []
            });
          });
          list.sort(function (a, b) {
            return String(b.date || "").localeCompare(String(a.date || ""));
          });
          state.tx = list;
          state.loading = false;
          render();
        }, function (err) {
          console.warn("[finance] tx subscribe failed", err);
          state.tx = [];
          state.loading = false;
          render();
          toast("財報資料讀取失敗：" + (err && err.message ? err.message : "請檢查權限"), true);
        });
      };

      const subscribeBank = function () {
        state.unsubBank = Model.bankCol(db, cid).onSnapshot(function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const v = d.data() || {};
            list.push({
              id: d.id,
              bookId: String(v.bookId || ""),
              bookName: String(v.bookName || ""),
              date: String(v.date || ""),
              summary: String(v.summary || ""),
              deposit: toNum(v.deposit, 0),
              withdraw: toNum(v.withdraw, 0),
              note: String(v.note || "")
            });
          });
          list.sort(function (a, b) {
            const c = String(b.date || "").localeCompare(String(a.date || ""));
            return c !== 0 ? c : String(a.id).localeCompare(String(b.id));
          });
          state.bank = list;
          render();
        }, function (err) {
          console.warn("[finance] bank subscribe failed", err);
          state.bank = [];
          render();
          toast("帳本紀錄讀取失敗：" + (err && err.message ? err.message : "請檢查權限"), true);
        });
      };

      const subscribeBooks = function () {
        state.unsubBooks = Model.bookCol(db, cid).onSnapshot(function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const v = d.data() || {};
            list.push({
              id: d.id,
              name: String(v.name || ""),
              type: String(v.type || ""),
              openingBalance: toNum(v.openingBalance, 0),
              openingDate: String(v.openingDate || ""),
              accountNo: String(v.accountNo || ""),
              note: String(v.note || ""),
              order: toNum(v.order, 0)
            });
          });
          list.sort(function (a, b) {
            if (a.order !== b.order) return a.order - b.order;
            return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant");
          });
          state.books = list;
          if (state.activeBookId && !list.some(function (bk) { return bk.id === state.activeBookId; })) {
            state.activeBookId = "";
          }
          render();
        }, function (err) {
          console.warn("[finance] books subscribe failed", err);
          state.books = [];
          render();
          toast("帳本讀取失敗：" + (err && err.message ? err.message : "請檢查權限"), true);
        });
      };

      const subscribeFees = function () {
        state.unsubFees = Model.feeCol(db, cid).onSnapshot(function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const v = d.data() || {};
            list.push({
              id: d.id,
              userId: String(v.userId || d.id || ""),
              unit: String(v.unit || ""),
              name: String(v.name || ""),
              amount: toNum(v.amount, 0),
              startMonth: String(v.startMonth || "").trim(),
              note: String(v.note || "")
            });
          });
          state.fees = list;
          render();
        }, function (err) {
          console.warn("[finance] fees subscribe failed", err);
          state.fees = [];
          render();
          toast("管理費讀取失敗：" + (err && err.message ? err.message : "請檢查權限"), true);
        });
      };

      /** 其他費用名目：每戶於各名目的金額設定 */
      const subscribeFeeExtras = function () {
        state.unsubFeeExtras = Model.feeExtraCol(db, cid).onSnapshot(function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const v = d.data() || {};
            const items = (Array.isArray(v.items) ? v.items : []).map(function (it) {
              return {
                category: String((it && it.category) || "").trim(),
                amount: toNum(it && it.amount, 0),
                startMonth: String((it && it.startMonth) || "").trim(),
                note: String((it && it.note) || ""),
                spaces: (Array.isArray(it && it.spaces) ? it.spaces : []).map(function (x) { return String(x || ""); }).filter(Boolean)
              };
            }).filter(function (it) { return it.category; });
            list.push({
              id: d.id,
              userId: String(v.userId || d.id || ""),
              unit: String(v.unit || ""),
              name: String(v.name || ""),
              items: items
            });
          });
          state.feeExtras = list;
          render();
        }, function (err) {
          console.warn("[finance] feeExtras subscribe failed", err);
          state.feeExtras = [];
          render();
        });
      };

      const subscribeBudgets = function () {
        state.unsubBudgets = Model.budgetCol(db, cid).onSnapshot(function (snap) {
          const map = {};
          snap.forEach(function (d) {
            const v = d.data() || {};
            const year = String(v.year || d.id || "").trim();
            if (!year) return;
            map[year] = (Array.isArray(v.items) ? v.items : []).map(function (it) {
              return {
                kind: it && it.kind === "expense" ? "expense" : "income",
                category: String((it && it.category) || ""),
                amount: toNum(it && it.amount, 0)
              };
            });
          });
          state.budgets = map;
          render();
        }, function (err) {
          console.warn("[finance] budgets subscribe failed", err);
          state.budgets = {};
          render();
        });
      };

      /** 已發送的催收通知紀錄（供管理費列表顯示「已通知」與避免重複催收） */
      const subscribeNotices = function () {
        state.unsubNotices = Model.noticeCol(db, cid).onSnapshot(function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const v = d.data() || {};
            list.push({
              id: d.id,
              residentId: String(v.residentId || ""),
              unit: String(v.unit || ""),
              name: String(v.name || ""),
              issuedAt: String(v.issuedAt || ""),
              deadline: String(v.deadline || ""),
              notifiedAt: toDateStr(v.notifiedAt),
              channels: Array.isArray(v.channels) ? v.channels.map(String) : [],
              months: Array.isArray(v.months) ? v.months.map(function (x) { return String((x && x.month) || ""); }) : [],
              totalOwe: toNum(v.totalOwe, 0)
            });
          });
          state.notices = list;
          render();
        }, function (err) {
          console.warn("[finance] notices subscribe failed", err);
          state.notices = [];
        });
      };

      /** 稽核紀錄（刪除等留痕動作） */
      const subscribeAudits = function () {
        state.unsubAudits = Model.auditCol(db, cid).onSnapshot(function (snap) {
          const list = [];
          snap.forEach(function (d) {
            const v = d.data() || {};
            list.push({
              id: d.id,
              action: String(v.action || ""),
              summary: String(v.summary || ""),
              reason: String(v.reason || ""),
              at: String(v.at || "") || tsToStr(v.atTs),
              by: String((v.by && v.by.name) || "")
            });
          });
          list.sort(function (a, b) { return String(b.at || "").localeCompare(String(a.at || "")); });
          state.audits = list;
          render();
        }, function (err) {
          console.warn("[finance] audit subscribe failed", err);
          state.audits = [];
        });
      };

      const subscribeConfig = function () {
        state.unsubCfg = Model.configDoc(db, cid).onSnapshot(function (snap) {
          const v = (snap && snap.exists && snap.data()) || null;
          state.config = {
            incomeCategories: v && Array.isArray(v.incomeCategories) ? v.incomeCategories.slice() : DEFAULT_CONFIG.incomeCategories.slice(),
            expenseCategories: v && Array.isArray(v.expenseCategories) ? v.expenseCategories.slice() : DEFAULT_CONFIG.expenseCategories.slice(),
            bookTypes: v && Array.isArray(v.bookTypes) ? v.bookTypes.slice() : DEFAULT_CONFIG.bookTypes.slice(),
            incomeTargets: v && Array.isArray(v.incomeTargets) ? v.incomeTargets.slice() : [],
            expenseTargets: v && Array.isArray(v.expenseTargets) ? v.expenseTargets.slice() : [],
            feeCategories: v && Array.isArray(v.feeCategories) ? v.feeCategories.slice() : [],
            feeParkingSel: Model.normalizeFeeParkingSel(v && v.feeParkingSel),
            recurring: v && Array.isArray(v.recurring) ? v.recurring.map(function (it) {
              const day = toNum(it && it.day, 1);
              return {
                id: String((it && it.id) || ""),
                kind: (it && it.kind) === "income" ? "income" : "expense",
                category: String((it && it.category) || ""),
                target: String((it && it.target) || ""),
                amount: toNum(it && it.amount, 0),
                bookId: String((it && it.bookId) || ""),
                day: Math.min(28, Math.max(1, Math.round(day) || 1)),
                note: String((it && it.note) || ""),
                active: !(it && it.active === false)
              };
            }) : [],
            enableDate: v && typeof v.enableDate === "string" ? v.enableDate : "",
            feeStartMonth: v && typeof v.feeStartMonth === "string" ? v.feeStartMonth : "",
            notice: Object.assign({}, DEFAULT_CONFIG.notice, (v && v.notice) || {}),
            pdfHeader: Model.normalizePdfHeader(Object.assign({}, DEFAULT_CONFIG.pdfHeader, (v && v.pdfHeader) || {})),
            pdfSigns: Model.normalizePdfSigns(v && v.pdfSigns)
          };
          /* 各費用名目已帶入的車位類別：由設定值還原（重整後仍保留） */
          state.feeParkingSel = Object.assign({}, state.config.feeParkingSel);
          state.configUpdatedAt = v ? tsToStr(v.updatedAt) : "";
          render();
        }, function (err) {
          console.warn("[finance] config subscribe failed", err);
        });
      };

      /** 讀取社區文件以取得帳號創建日期（作為報表啟用日期預設值）與社區代號（username） */
      const subscribeCommunity = function () {
        state.unsubCommunity = db.collection("communities").doc(cid).onSnapshot(function (snap) {
          const v = (snap && snap.exists && snap.data()) || {};
          state.communityCreatedAt = toDateStr(v.createdAt);
          state.communityCode = String(v.username || "").trim();
          render();
        }, function (err) {
          console.warn("[finance] community subscribe failed", err);
        });
      };

      /** 是否為住戶類型帳號（比照住戶造冊的判斷） */
      const isResidentRole = function (role) {
        const r = String(role || "").trim();
        if (!r) return true;
        if (r === "community" || r === "社區") return false;
        if (r === "admin" || r === "系統管理員" || r === "系統管理者" || r === "系統") return false;
        return r === "resident" || r === "住戶" || r === "居民" || r === "住戶帳號";
      };

      /** 自動帶入目前社區的住戶與委員帳號，作為收入對象 */
      const subscribeResidents = function () {
        const byCommunity = [];
        const byIdList = [];
        const emit = function () {
          const merged = new Map();
          byCommunity.concat(byIdList).forEach(function (d) {
            if (d && d.id) merged.set(String(d.id), d);
          });
          state.residents = Array.from(merged.values())
            .map(function (d) {
              const v = (d && typeof d.data === "function") ? (d.data() || {}) : {};
              const houseNo = String(v.houseNo || v.unit || "").trim();
              const subUnit = String(v.subUnit || "").trim();
              const unit = subUnit ? (houseNo ? houseNo + "-" + subUnit : subUnit) : houseNo;
              const name = String(v.displayName || v.name || "").trim();
              const category = String(v.category || v.residentCategory || "").trim();
              const roles = Array.isArray(v.residentRoles) ? v.residentRoles.map(String) : [];
              const isCommittee = category.indexOf("委員") !== -1 ||
                roles.some(function (r) { return r.indexOf("委員") !== -1; });
              return {
                id: String(d.id || ""),
                role: String(v.role || ""),
                status: String(v.status || ""),
                unit: unit,
                subUnit: subUnit,
                unitNo: String(v.unitNo || "").trim(),
                name: name,
                email: String(v.email || v.username || ""),
                phone: String(v.phone || v.mobile || v.phoneNumber || ""),
                isCommittee: isCommittee,
                label: [unit, name].filter(Boolean).join(" ") || String(v.email || v.username || "").trim() || "未命名住戶"
              };
            })
            .filter(function (r) { return isResidentRole(r.role) && r.status !== "pending"; })
            .sort(function (a, b) {
              const ua = String(a.unit || "");
              const ub = String(b.unit || "");
              if (ua !== ub) return ua.localeCompare(ub, "zh-Hant");
              return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant");
            });
          render();
        };
        const onErr = function (which) {
          return function (err) {
            console.warn("[finance] residents subscribe failed (" + which + ")", err);
          };
        };
        const u1 = db.collection("users").where("community", "==", cid).onSnapshot(function (snap) {
          byCommunity.length = 0;
          (snap && snap.docs ? snap.docs : []).forEach(function (d) { byCommunity.push(d); });
          emit();
        }, onErr("community"));
        const u2 = db.collection("users").where("communityIds", "array-contains", cid).onSnapshot(function (snap) {
          byIdList.length = 0;
          (snap && snap.docs ? snap.docs : []).forEach(function (d) { byIdList.push(d); });
          emit();
        }, onErr("communityIds"));
        state.unsubResidents = function () {
          try { u1(); } catch (e) { /* 忽略 */ }
          try { u2(); } catch (e) { /* 忽略 */ }
        };
      };

      /**
       * 車位管理：讀取社區車位清單（communities/{cid}/parkingSpaces）。
       * 資料來源為「車位管理」內各子分頁（各車位類別）之車位；「設定」子分頁不含車位資料，故不影響。
       * 用於「管理費」住戶列表可選擇顯示「車位編號」欄位。
       */
      const subscribeSpaces = function () {
        if (state.unsubSpaces) { try { state.unsubSpaces(); } catch (e) { /* 忽略 */ } state.unsubSpaces = null; }
        const ref = db.collection("communities").doc(cid);
        const u1 = ref.collection("parkingSpaces")
          .onSnapshot(function (snap) {
            state.spaces = (snap && snap.docs ? snap.docs : []).map(function (d) {
              const v = (d && typeof d.data === "function") ? (d.data() || {}) : {};
              return {
                id: String(d.id || ""),
                category: String(v.category || ""),
                spaceNo: String(v.spaceNo || ""),
                area: String(v.area || ""),
                nature: String(v.nature || ""),
                userUid: String(v.userUid || ""),
                userName: String(v.userName || ""),
                ownerUid: String(v.ownerUid || ""),
                ownerName: String(v.ownerName || "")
              };
            });
            render();
          }, function (err) {
            console.warn("[finance] parkingSpaces subscribe failed", err);
          });
        /* 車位管理設定：車位類別（子分頁）清單，供「操作」欄設定按鈕挑選帶入來源 */
        const u2 = ref.collection("parkingSpaceConfig").doc("config")
          .onSnapshot(function (snap) {
            const v = (snap && snap.exists && snap.data && snap.data()) || {};
            const custom = Array.isArray(v.categories) ? v.categories : [];
            const out = ["汽車"];
            custom.forEach(function (c) {
              const s = String(c || "").trim();
              if (s && out.indexOf(s) === -1) out.push(s);
            });
            state.parkingCats = out;
            render();
          }, function (err) {
            console.warn("[finance] parkingSpaceConfig subscribe failed", err);
          });
        state.unsubSpaces = function () {
          try { u1(); } catch (e) { /* 忽略 */ }
          try { u2(); } catch (e) { /* 忽略 */ }
        };
      };

      /** 車位管理可帶入的車位類別（子分頁；固定「汽車」在最前，其後為自訂類別與實際出現的類別） */
      const parkingCategories = function () {
        const out = [];
        const push = function (c) {
          const s = String(c || "").trim();
          if (s && out.indexOf(s) === -1) out.push(s);
        };
        (state.parkingCats || []).forEach(push);
        (state.spaces || []).forEach(function (s) { push(s.category); });
        if (!out.length) out.push("汽車");
        return out;
      };

      /** 車位顯示文字（僅車位編號；查無車位資料時顯示原始值） */
      const spaceLabelOf = function (id) {
        const key = String(id || "");
        const s = (state.spaces || []).find(function (x) { return String(x.id) === key; });
        if (!s) return key;
        return String(s.spaceNo || "") || key;
      };

      /** 某住戶於指定費用名目所選的車位（存於費用名目的 spaces 欄位，值為車位 id） */
      const itemSpacesOf = function (residentId, feeCat) {
        const rec = (state.feeExtras || []).find(function (x) { return String(x.userId) === String(residentId || ""); });
        const it = rec && Array.isArray(rec.items)
          ? rec.items.find(function (x) { return String(x.category || "") === String(feeCat || ""); })
          : null;
        return it && Array.isArray(it.spaces) ? it.spaces.slice() : [];
      };

      /** 各子分頁（費用名目）獨立記錄已勾選的車位類別：{ [費用名目]: [車位類別] } */
      const parkingSelOf = function (feeCat) {
        const map = state.feeParkingSel || {};
        const arr = map[String(feeCat || "")];
        return Array.isArray(arr) ? arr : [];
      };

      /** 設定某子分頁已勾選的車位類別 */
      const setParkingSelOf = function (feeCat, arr) {
        const map = state.feeParkingSel || {};
        const next = Object.assign({}, map);
        next[String(feeCat || "")] = (arr || []).slice();
        state.feeParkingSel = next;
      };

      /** 「車位編號」儲存格：顯示該費用名目已選車位；點選欄位即可挑選（可單選或複選；來源：車位管理該類別全部車位） */
      const parkingCellOf = function (residentId, feeCat) {
        const ids = itemSpacesOf(residentId, feeCat);
        const list = ids.length
          ? ids.map(function (id) { return '<div style="margin:2px 0;">' + esc(spaceLabelOf(id)) + "</div>"; }).join("")
          : '<span style="color:#9ca3af;">未選擇</span>';
        if (!canWrite) return list;
        return '<div data-fin-space-pick="' + esc(residentId) +
          '" data-fin-space-pick-cat="' + esc(feeCat) +
          '" title="點選可挑選車位編號（可單選或複選；來源：車位管理）" ' +
          'style="cursor:pointer;min-height:22px;padding:4px 6px;border:1px dashed rgba(17,24,39,.18);border-radius:8px;">' +
          list + "</div>";
      };

      /** 點擊「車位挑選」選單以外區域時關閉 */
      const onSpacePickerDocClick = function (e) {
        if (state.spacePickerEl && !state.spacePickerEl.contains(e.target)) closeSpacePicker();
      };

      /** 關閉「車位挑選」選單 */
      const closeSpacePicker = function () {
        if (state.spacePickerEl && state.spacePickerEl.parentNode) {
          state.spacePickerEl.parentNode.removeChild(state.spacePickerEl);
        }
        state.spacePickerEl = null;
        document.removeEventListener("click", onSpacePickerDocClick, false);
      };

      /**
       * 開啟「車位編號」挑選器：列出「車位管理」中所選車位類別的全部車位（可單選或複選）。
       * @param anchorBtn 觸發按鈕（定位錨點）
       * @param cats      要列出的車位類別（空陣列時列出全部）
       * @param selected  目前已選車位 id 陣列
       * @param onApply   按下「完成」時回呼（帶入最新選取陣列）
       */
      const openSpacePicker = function (anchorBtn, cats, selected, onApply) {
        if (state.spacePickerEl) { closeSpacePicker(); return; }
        const selCats = (Array.isArray(cats) && cats.length) ? cats : parkingCategories();
        const list = (state.spaces || []).filter(function (s) {
          return selCats.indexOf(s.category) !== -1;
        }).slice().sort(function (a, b) {
          const aa = String(a.area || ""), ba = String(b.area || "");
          if (aa !== ba) return aa.localeCompare(ba, "zh-Hant");
          return String(a.spaceNo || "").localeCompare(String(b.spaceNo || ""), "zh-Hant", { numeric: true });
        });
        const picked = (Array.isArray(selected) ? selected : []).map(String);
        const menu = document.createElement("div");
        menu.className = "fin-popmenu";
        menu.style.cssText = "position:fixed;z-index:1000001;background:#fff;border:1px solid rgba(17,24,39,.14);" +
          "border-radius:12px;box-shadow:0 14px 34px rgba(0,0,0,.18);padding:8px;min-width:240px;max-width:min(86vw,340px);";
        const rowsHtml = list.length
          ? list.map(function (s) {
              const on = picked.indexOf(String(s.id)) !== -1;
              const text = [s.area, s.spaceNo].filter(Boolean).join(" ") || "（未命名）";
              const catTag = (s.category && s.category !== "汽車")
                ? '<span class="fin-tag" style="background:rgba(29,78,216,.12);color:#1d4ed8;margin-right:4px;">' + esc(s.category) + "</span>"
                : "";
              return '<label style="display:flex;gap:8px;align-items:center;padding:7px 8px;border-radius:8px;cursor:pointer;font-weight:700;font-size:calc(13px * var(--fs, 1));">' +
                '<input type="checkbox" data-fin-space-id="' + esc(s.id) + '"' + (on ? " checked" : "") + ' style="width:16px;height:16px;"/>' +
                "<span>" + catTag + esc(text) + "</span></label>";
            }).join("")
          : '<div style="padding:10px 8px;color:#6b7280;font-weight:700;font-size:calc(12px * var(--fs, 1));">所選車位類別尚無車位資料。</div>';
        menu.innerHTML =
          '<div style="padding:4px 8px 6px;font-size:calc(11px * var(--fs, 1));font-weight:900;color:#6b7280;">選擇車位編號（' + esc(selCats.join("、")) + "）</div>" +
          '<div style="max-height:min(52vh,320px);overflow:auto;">' + rowsHtml + "</div>" +
          '<div style="border-top:1px solid rgba(17,24,39,.08);margin:6px 0 4px;"></div>' +
          '<div style="display:flex;gap:6px;">' +
          '<button type="button" data-fin-space-clear="1" style="flex:1;padding:7px 8px;border:0;background:rgba(17,24,39,.05);border-radius:8px;cursor:pointer;font-weight:800;font-size:calc(12px * var(--fs, 1));color:#b91c1c;">清除全部</button>' +
          '<button type="button" data-fin-space-done="1" style="flex:1;padding:7px 8px;border:0;background:#1d4ed8;border-radius:8px;cursor:pointer;font-weight:800;font-size:calc(12px * var(--fs, 1));color:#fff;">完成</button>' +
          "</div>";
        document.body.appendChild(menu);
        const rect = anchorBtn.getBoundingClientRect();
        const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - menu.offsetHeight - 8));
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8));
        menu.style.top = top + "px";
        menu.style.left = left + "px";
        state.spacePickerEl = menu;
        menu.querySelectorAll("[data-fin-space-id]").forEach(function (cb) {
          cb.onchange = function () {
            const id = cb.getAttribute("data-fin-space-id");
            const i = picked.indexOf(id);
            if (cb.checked && i === -1) picked.push(id);
            if (!cb.checked && i !== -1) picked.splice(i, 1);
          };
        });
        const clearBtn = menu.querySelector("[data-fin-space-clear]");
        if (clearBtn) clearBtn.onclick = function () {
          picked.length = 0;
          menu.querySelectorAll("[data-fin-space-id]").forEach(function (cb) { cb.checked = false; });
        };
        const doneBtn = menu.querySelector("[data-fin-space-done]");
        if (doneBtn) doneBtn.onclick = function () {
          if (typeof onApply === "function") onApply(picked.slice());
          closeSpacePicker();
        };
        window.setTimeout(function () { document.addEventListener("click", onSpacePickerDocClick, false); }, 0);
      };

      /** 點擊「車位類別」選單以外區域時關閉 */
      const onParkingMenuDocClick = function (e) {
        if (state.parkingMenuEl && !state.parkingMenuEl.contains(e.target)) closeParkingMenu();
      };

      /** 關閉「車位類別」選單 */
      const closeParkingMenu = function () {
        if (state.parkingMenuEl && state.parkingMenuEl.parentNode) {
          state.parkingMenuEl.parentNode.removeChild(state.parkingMenuEl);
        }
        state.parkingMenuEl = null;
        document.removeEventListener("click", onParkingMenuDocClick, false);
      };

      /** 開啟「車位類別」選單：勾選要帶入的車位管理子分頁（如汽車、機車）。各子分頁各自獨立。 */
      const openParkingMenu = function (anchorBtn, feeCat) {
        if (state.parkingMenuEl) { closeParkingMenu(); return; }
        const key = String(feeCat || "");
        const cats = parkingCategories();
        const picked = parkingSelOf(key).slice();
        const menu = document.createElement("div");
        menu.className = "fin-popmenu";
        menu.style.cssText = "position:fixed;z-index:1000000;background:#fff;border:1px solid rgba(17,24,39,.14);" +
          "border-radius:12px;box-shadow:0 14px 34px rgba(0,0,0,.18);padding:8px;min-width:200px;";
        menu.innerHTML =
          '<div style="padding:4px 8px 6px;font-size:calc(11px * var(--fs, 1));font-weight:900;color:#6b7280;">帶入車位類別（車位管理）</div>' +
          cats.map(function (c) {
            const on = picked.indexOf(c) !== -1;
            return '<label style="display:flex;gap:8px;align-items:center;padding:7px 8px;border-radius:8px;cursor:pointer;font-weight:700;font-size:calc(13px * var(--fs, 1));">' +
              '<input type="checkbox" data-ps-cat="' + esc(c) + '"' + (on ? " checked" : "") + ' style="width:16px;height:16px;"/>' +
              "<span>" + esc(c) + "</span></label>";
          }).join("") +
          '<div style="border-top:1px solid rgba(17,24,39,.08);margin:6px 0 4px;"></div>' +
          '<button type="button" data-ps-cat-all="1" style="width:100%;text-align:left;padding:7px 8px;border:0;background:transparent;border-radius:8px;cursor:pointer;font-weight:800;font-size:calc(12px * var(--fs, 1));color:#1d4ed8;">全部帶入</button>' +
          '<button type="button" data-ps-cat-clear="1" style="width:100%;text-align:left;padding:7px 8px;border:0;background:transparent;border-radius:8px;cursor:pointer;font-weight:800;font-size:calc(12px * var(--fs, 1));color:#b91c1c;">不顯示車位欄</button>' +
          '<div style="border-top:1px solid rgba(17,24,39,.08);margin:6px 0 4px;"></div>' +
          '<button type="button" data-ps-cat-ok="1" style="width:100%;padding:8px;border:0;background:#1d4ed8;border-radius:8px;cursor:pointer;font-weight:800;font-size:calc(13px * var(--fs, 1));color:#fff;">確定</button>';
        document.body.appendChild(menu);
        const rect = anchorBtn.getBoundingClientRect();
        const top = Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - menu.offsetHeight - 8));
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8));
        menu.style.top = top + "px";
        menu.style.left = left + "px";
        state.parkingMenuEl = menu;
        /* 選取先存於本機，按「確定」才套用並寫入設定（重整後仍保留） */
        const syncChecks = function () {
          menu.querySelectorAll("[data-ps-cat]").forEach(function (cb) {
            cb.checked = picked.indexOf(cb.getAttribute("data-ps-cat")) !== -1;
          });
        };
        menu.querySelectorAll("[data-ps-cat]").forEach(function (cb) {
          cb.onchange = function () {
            const val = cb.getAttribute("data-ps-cat");
            const i = picked.indexOf(val);
            if (cb.checked && i === -1) picked.push(val);
            if (!cb.checked && i !== -1) picked.splice(i, 1);
          };
        });
        const allBtn = menu.querySelector("[data-ps-cat-all]");
        if (allBtn) allBtn.onclick = function () {
          picked.length = 0;
          Array.prototype.push.apply(picked, cats);
          syncChecks();
        };
        const clearBtn = menu.querySelector("[data-ps-cat-clear]");
        if (clearBtn) clearBtn.onclick = function () {
          picked.length = 0;
          syncChecks();
        };
        const okBtn = menu.querySelector("[data-ps-cat-ok]");
        if (okBtn) okBtn.onclick = function () {
          setParkingSelOf(key, picked.slice());
          render();
          closeParkingMenu();
          const next = currentConfig();
          next.feeParkingSel = Model.normalizeFeeParkingSel(state.feeParkingSel);
          saveConfig(next, "已儲存車位類別設定");
        };
        /* 點擊選單以外區域時關閉（延後註冊，避免本次點擊立即關閉） */
        window.setTimeout(function () { document.addEventListener("click", onParkingMenuDocClick, false); }, 0);
      };

      /** 收入對象可選清單＝住戶帳號（自動）＋自訂對象 */
      const incomeTargetOptions = function () {
        const out = [];
        state.residents.forEach(function (r) {
          if (r.label && out.indexOf(r.label) === -1) out.push(r.label);
        });
        cfgList("incomeTargets").forEach(function (v) {
          if (v && out.indexOf(v) === -1) out.push(v);
        });
        return out;
      };

      /** 依收入對象（住戶標籤）比對住戶名單，取出對應戶號（比對不到時回傳空字串） */
      const residentUnitOf = function (target) {
        const t = String(target || "").trim();
        if (!t) return "";
        const exact = state.residents.find(function (r) { return String(r.label || "") === t; });
        if (exact) return String(exact.unit || "");
        const byUnit = state.residents.find(function (r) {
          const u = String(r.unit || "");
          return u && (t === u || t.indexOf(u + " ") === 0);
        });
        return byUnit ? String(byUnit.unit || "") : "";
      };

      /** 依戶號比對住戶名單，取出對應姓名（比對不到時回傳空字串） */
      const residentNameOf = function (unit) {
        const u = String(unit || "").trim();
        if (!u) return "";
        const r = state.residents.find(function (x) { return String(x.unit || "") === u; });
        return r ? String(r.name || "") : "";
      };

      /** 將對象字串拆為 { unit, name }：住戶標籤 → 戶號＋姓名；非住戶對象 → 只回傳名稱 */
      const targetUnitNameOf = function (target) {
        const raw = String(target || "").trim();
        if (!raw) return { unit: "", name: "" };
        const unit = residentUnitOf(raw);
        if (unit) {
          const rest = raw.slice(unit.length).trim();
          return { unit: unit, name: rest || residentNameOf(unit) };
        }
        return { unit: "", name: raw };
      };

      /**
       * 批次匯入的對象欄位正規化：
       * - 若只輸入戶號，自動補上姓名 → "戶號 姓名"
       * - 若已含姓名（或非住戶對象），則原樣回傳
       */
      const normalizeTarget = function (raw) {
        const t = String(raw || "").trim();
        if (!t) return "";
        /* 已經是住戶標籤格式（戶號 + 空格 + 姓名）則不重複處理 */
        const already = state.residents.find(function (r) { return String(r.label || "") === t; });
        if (already) return t;
        /* 若輸入值剛好是某住戶的戶號，則補上姓名 */
        const byUnit = state.residents.find(function (r) {
          const u = String(r.unit || "");
          return u && (t === u || t.indexOf(u + " ") === 0);
        });
        if (byUnit) {
          const u = String(byUnit.unit || "");
          const name = String(byUnit.name || "");
          return name ? (u + " " + name) : u;
        }
        return t;
      };

      /* ---------------- 管理費 ---------------- */

      /** 該住戶的管理費設定（以 users 文件 ID 對應） */
      const feeOf = function (userId) {
        return state.fees.find(function (f) { return f.userId === String(userId || ""); }) || null;
      };

      /** 「設定」子分頁統一設定的預設起算月份（YYYY-MM；未設定時為空＝不限制） */
      const defaultFeeStart = function () {
        const s = String((state.config && state.config.feeStartMonth) || "").trim();
        return /^\d{4}-\d{2}$/.test(s) ? s : "";
      };

      /** 該住戶的管理費起算月份（YYYY-MM）：住戶個別設定優先，未設定時採用「設定」子分頁的統一預設 */
      const feeStartMonth = function (userId) {
        const f = feeOf(userId);
        const s = f ? String(f.startMonth || "").trim() : "";
        return /^\d{4}-\d{2}$/.test(s) ? s : defaultFeeStart();
      };

      /** 管理費的固定科目名稱（其餘費用名目為社區自訂） */
      const BASE_FEE_CAT = "管理費";

      /** 該住戶的額外費用名目設定清單（[{category, amount, startMonth, note}]） */
      const extraItemsOf = function (userId) {
        const rec = state.feeExtras.find(function (x) { return String(x.userId) === String(userId || ""); });
        return rec && Array.isArray(rec.items) ? rec.items : [];
      };

      /** 該住戶於指定額外名目的設定（找不到時回傳 null） */
      const extraItemOf = function (userId, category) {
        const cat = String(category || "");
        return extraItemsOf(userId).find(function (it) { return String(it.category || "") === cat; }) || null;
      };

      /** 額外名目的起算月份（YYYY-MM）：個別設定優先，未設定時採用「設定」子分頁的統一預設 */
      const extraStartMonth = function (item) {
        const s = item ? String(item.startMonth || "").trim() : "";
        return /^\d{4}-\d{2}$/.test(s) ? s : defaultFeeStart();
      };

      /** 指定月份「科目（category）→ 收入對象（住戶）」的實收金額索引 */
      const paidIndex = function (mm) {
        const map = {};
        state.tx.forEach(function (t) {
          if (t.kind === "expense") return;
          if (!coversMonth(t, mm)) return;
          const key = String(t.target || "").trim();
          if (!key) return;
          const cat = String(t.category || "").trim();
          if (!map[cat]) map[cat] = {};
          map[cat][key] = (map[cat][key] || 0) + toNum(t.amount, 0);
        });
        return map;
      };

      /** 由索引取出某科目對某住戶的實收金額 */
      const paidLookup = function (idx, category, label) {
        const byCat = (idx || {})[String(category || "")] || {};
        return toNum(byCat[String(label || "")] || 0, 0);
      };

      /** 該住戶於指定月份的應收費用明細（管理費＋已起算的額外名目）：[{category, amount}] */
      const feeDueByCat = function (r, mm) {
        const out = [];
        const f = feeOf(r.id);
        const baseAmt = f ? toNum(f.amount, 0) : 0;
        if (baseAmt > 0) {
          const start = feeStartMonth(r.id);
          if (!(start && mm < start)) out.push({ category: BASE_FEE_CAT, amount: baseAmt });
        }
        extraItemsOf(r.id).forEach(function (it) {
          const amt = toNum(it.amount, 0);
          if (amt <= 0) return;
          const cat = String(it.category || "").trim();
          if (!cat) return;
          const start = extraStartMonth(it);
          if (start && mm < start) return;
          out.push({ category: cat, amount: amt });
        });
        return out;
      };

      /** 財報紀錄是否歸屬指定月份（有填沖銷月份時以沖銷月份為準，否則看日期） */
      const coversMonth = function (t, mm) {
        const ms = Array.isArray(t.months) ? t.months : [];
        if (ms.length) return ms.indexOf(mm) !== -1;
        return String(t.date || "").slice(0, 7) === mm;
      };

      /** 指定月份的應收（管理費＋其他名目）、實收與未繳住戶明細 */
      const feeSummary = function (mm) {
        const idx = paidIndex(mm);
        let due = 0;
        let received = 0;
        const rows = [];
        state.residents.forEach(function (r) {
          const byCat = feeDueByCat(r, mm);
          if (!byCat.length) return;
          let rdue = 0;
          let rgot = 0;
          byCat.forEach(function (c) {
            rdue += c.amount;
            rgot += Math.min(paidLookup(idx, c.category, r.label), c.amount);
          });
          due += rdue;
          received += rgot;
          rows.push({
            unit: String(r.unit || ""),
            name: String(r.name || ""),
            label: String(r.label || ""),
            amount: rdue,
            startMonth: feeStartMonth(r.id),
            paid: rgot,
            owe: Math.max(0, rdue - rgot)
          });
        });
        rows.sort(function (a, b) {
          const ua = a.unit || a.name;
          const ub = b.unit || b.name;
          const c = String(ua).localeCompare(String(ub), "zh-Hant");
          return c !== 0 ? c : String(a.name).localeCompare(String(b.name), "zh-Hant");
        });
        return {
          due: due,
          received: received,
          owe: due - received,
          rows: rows,
          unpaid: rows.filter(function (x) { return x.owe > 0; })
        };
      };

      /**
       * 指定月份的管理費收繳明細（月報表「管理費收繳統計」用）：
       * - curReceived：本月應收且已收（費用權利認列於本月）
       * - curOwe：本月應收未收
       * - priorPaid：本月入帳（依認列日期）、沖銷前期月份（< 本月）的金額
       * - priorOwe：截至本月之前、前期累計未收金額
       * - advance：本月入帳、沖銷未來月份（> 本月）的金額（預收）
       */
      const feeCollectionStats = function (mm) {
        const s = feeSummary(mm);
        /* 費用科目集合（管理費＋自訂費用名目），用以辨識費用收入紀錄 */
        const catSet = {};
        catSet[BASE_FEE_CAT] = true;
        cfgList("feeCategories").forEach(function (c) { catSet[String(c || "").trim()] = true; });
        const isFeeCat = function (cat) { return !!catSet[String(cat || "").trim()]; };

        /* 本月入帳（依認列日期）沖銷前期／未來月份的金額 */
        let priorPaid = 0;
        let advance = 0;
        state.tx.forEach(function (t) {
          if (t.kind === "expense") return;
          if (!isFeeCat(t.category)) return;
          const cashMonth = String(t.date || "").slice(0, 7);
          if (cashMonth !== mm) return;
          const covered = (Array.isArray(t.months) && t.months.length)
            ? t.months.map(function (x) { return String(x || ""); })
            : [cashMonth];
          const per = toNum(t.amount, 0) / covered.length;
          covered.forEach(function (cm) {
            if (cm < mm) priorPaid += per;
            else if (cm > mm) advance += per;
          });
        });

        /* 前期累計未收：自最早起算月起，統計所有早於本月的月份之欠繳 */
        let from = String(enableDate() || "").slice(0, 7);
        const noteFrom = function (v) {
          const s2 = String(v || "").slice(0, 7);
          if (/^\d{4}-\d{2}$/.test(s2) && (!from || s2 < from)) from = s2;
        };
        state.residents.forEach(function (r) {
          noteFrom(feeStartMonth(r.id));
          extraItemsOf(r.id).forEach(function (it) { noteFrom(extraStartMonth(it)); });
        });
        let priorOwe = 0;
        if (/^\d{4}-\d{2}$/.test(from) && from < mm) {
          monthsOfRange(from, shiftMonth(mm, -1)).forEach(function (m2) {
            priorOwe += feeSummary(m2).owe;
          });
        }

        return {
          curDue: s.due,
          curReceived: s.received,
          curOwe: s.owe,
          priorPaid: priorPaid,
          priorOwe: priorOwe,
          advance: advance
        };
      };

      /** 上一個月（YYYY-MM）：管理費結算基準 */
      const prevMonthStr = function () {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - 1);
        return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
      };

      /** 由指定月份（預設報表啟用月份）起算至「上月」的月份清單（最多 24 個月） */
      const monthsUntilPrev = function (startMonth) {
        const end = prevMonthStr();
        const start = String(startMonth || enableDate() || "").slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(start)) return [end];
        const out = [];
        let y = Number(start.slice(0, 4));
        let m = Number(start.slice(5, 7));
        const ey = Number(end.slice(0, 4));
        const em = Number(end.slice(5, 7));
        while (y < ey || (y === ey && m <= em)) {
          out.push(y + "-" + pad2(m));
          m += 1;
          if (m > 12) { m = 1; y += 1; }
        }
        return out.slice(-24);
      };

      /** 逐月計算各住戶的欠繳明細（管理費＋其他名目）：回傳 userId → [{month, amount, paid, owe}] */
      const feeArrears = function () {
        /* 起算月份取「報表啟用月份」與各住戶設定月份（含額外名目）中最早者 */
        let from = String(enableDate() || "").slice(0, 7);
        const noteFrom = function (s) {
          if (/^\d{4}-\d{2}$/.test(s) && (!from || s < from)) from = s;
        };
        state.residents.forEach(function (r) {
          noteFrom(feeStartMonth(r.id));
          extraItemsOf(r.id).forEach(function (it) { noteFrom(extraStartMonth(it)); });
        });
        const months = monthsUntilPrev(from);
        const idxs = {};
        months.forEach(function (mm) { idxs[mm] = paidIndex(mm); });
        const out = {};
        state.residents.forEach(function (r) {
          const list = [];
          months.forEach(function (mm) {
            const byCat = feeDueByCat(r, mm);
            if (!byCat.length) return;
            const idx = idxs[mm] || {};
            let rdue = 0;
            let rgot = 0;
            const byCatOwe = {};
            byCat.forEach(function (c) {
              const got = Math.min(paidLookup(idx, c.category, r.label), c.amount);
              rdue += c.amount;
              rgot += got;
              byCatOwe[c.category] = toNum(byCatOwe[c.category], 0) + (c.amount - got);
            });
            const owe = Math.max(0, rdue - rgot);
            if (owe > 0) list.push({ month: mm, amount: rdue, paid: rdue - owe, owe: owe, cats: byCatOwe });
          });
          if (list.length) out[r.id] = list;
        });
        return out;
      };

      /** 月份加減（YYYY-MM） */
      const shiftMonthStr = function (mm, delta) {
        const y = Number(String(mm || "").slice(0, 4));
        const m = Number(String(mm || "").slice(5, 7));
        if (!y || !m) return "";
        const d = new Date(y, m - 1 + Number(delta || 0), 1);
        return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
      };

      /**
       * 欠繳看板：彙整每戶的欠繳期數、連續欠繳月數、欠繳總額與最近欠繳月份
       * 連續欠繳月數＝自「上月」往回連續未繳的月數
       */
      const arrearsBoard = function () {
        const arr = feeArrears();
        const prev = prevMonthStr();
        const mm = todayStr().slice(0, 7);
        /* 當期應繳：本月（管理費＋已起算的額外名目）應收扣除本月已收金額後的「尚未繳納」金額 */
        const dueNow = {};
        feeSummary(mm).rows.forEach(function (x) { dueNow[String(x.label || "")] = x.owe; });
        return state.residents.map(function (r) {
          const list = arr[r.id] || [];
          const due = toNum(dueNow[String(r.label || "")], 0);
          /* 無往月欠繳、但當期（本月）仍有未繳金額者，一併列入，才能看到「當期應繳」資料 */
          if (!list.length && due <= 0) return null;
          const map = {};
          list.forEach(function (x) { map[x.month] = true; });
          let streak = 0;
          let cur = prev;
          while (map[cur] && streak < 240) {
            streak += 1;
            cur = shiftMonthStr(cur, -1);
          }
          return {
            unit: String(r.unit || ""),
            name: String(r.name || ""),
            label: String(r.label || ""),
            months: list.length,
            streak: streak,
            /* 當期應繳：本月應繳但尚未繳納的金額 */
            due: due,
            owe: list.reduce(function (a, x) { return a + toNum(x.owe, 0); }, 0),
            latest: list[list.length - 1] ? String(list[list.length - 1].month || "") : ""
          };
        }).filter(Boolean);
      };

      /* ---------------- 催收通知（內容、管道與紀錄） ---------------- */

      /** 通知管道代碼 → 顯示名稱 */
      const NOTICE_CHANNELS = {
        line: "LINE", email: "Email", sms: "簡訊", copy: "複製文字", pdf: "PDF", image: "圖片", print: "列印"
      };

      /** 日期字串（YYYY-MM-DD）加減天數 */
      const addDays = function (ymdStr, days) {
        const m = String(ymdStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return String(ymdStr || "");
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        d.setDate(d.getDate() + toNum(days, 0));
        return ymd(d);
      };

      /** 催收通知設定（未填欄位沿用系統預設用語） */
      const noticeCfg = function (over) {
        return Object.assign({}, DEFAULT_CONFIG.notice, (state.config && state.config.notice) || {}, over || {});
      };

      /** 取得 PDF 抬頭設定（合併預設值與使用者設定；社區代號留空時採用社區帳號的 username） */
      const pdfHeaderCfg = function (over) {
        const h = Model.normalizePdfHeader(Object.assign({},
          DEFAULT_CONFIG.pdfHeader,
          (state.config && state.config.pdfHeader) || {},
          over || {}));
        if (!h.communityCode) h.communityCode = String(state.communityCode || "");
        return h;
      };

      /** 取得 PDF 簽核欄位名稱清單（可由設定自訂；預設為主任委員…製表人） */
      const pdfSignsCfg = function (over) {
        if (over != null) return Model.normalizePdfSigns(over);
        return Model.normalizePdfSigns((state.config && state.config.pdfSigns) || DEFAULT_CONFIG.pdfSigns);
      };

      /** 組出通知函內容（含自訂用語與繳納期限天數） */
      const buildNoticePayload = function (resident, months, override) {
        const cfg = noticeCfg(override);
        const at = todayStr();
        const days = toNum(cfg.dueDays, 15);
        return {
          communityName: String(context.communityName || cName || "本社區"),
          residentId: String((resident && resident.id) || ""),
          unit: String((resident && resident.unit) || ""),
          name: String((resident && resident.name) || ""),
          issuedAt: at,
          deadline: addDays(at, days > 0 ? days : 15),
          contact: cfg.contact,
          note: cfg.note,
          docTitle: cfg.docTitle,
          signer: cfg.signer,
          subject: cfg.subject,
          closing: cfg.closing,
          months: months || []
        };
      };

      /** 各住戶最近一次的通知紀錄（供管理費列表顯示「已通知」） */
      const noticeByResident = function () {
        const map = {};
        state.notices.forEach(function (n) {
          if (!n.residentId) return;
          const cur = map[n.residentId];
          const key = String(n.notifiedAt || n.issuedAt || "");
          if (!cur || key >= String(cur.notifiedAt || cur.issuedAt || "")) map[n.residentId] = n;
        });
        return map;
      };

      /** 通知紀錄的日期標示（MM/DD） */
      const noticeDayLabel = function (n) {
        const m = String((n && (n.notifiedAt || n.issuedAt)) || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
        return m ? m[2] + "/" + m[3] : "";
      };

      /** 讀取設定頁的催收通知欄位 */
      const readNoticeForm = function () {
        const read = function (k) {
          const el = container.querySelector('[data-fin-notice-field="' + k + '"]');
          return el ? String(el.value || "").trim() : "";
        };
        return Model.normalizeNotice({
          docTitle: read("docTitle"),
          signer: read("signer"),
          contact: read("contact"),
          dueDays: read("dueDays"),
          subject: read("subject"),
          closing: read("closing"),
          note: read("note")
        });
      };

      /** 讀取「PDF 抬頭設定」表單 */
      const readPdfHeaderForm = function () {
        const read = function (sel) {
          const el = container.querySelector(sel);
          return el ? String(el.value || "") : "";
        };
        const readCode = function (k) {
          const el = container.querySelector('[data-fin-hdr-code="' + k + '"]');
          return el ? String(el.value || "") : "";
        };
        const logoEl = container.querySelector('[data-fin-hdr-logo]');
        return Model.normalizePdfHeader({
          logo: logoEl ? String(logoEl.getAttribute("data-logo") || "") : "",
          companyCode: read('[data-fin-hdr-company]'),
          communityCode: read('[data-fin-hdr-community]'),
          formCodes: {
            day: readCode("day"),
            month: readCode("month"),
            year: readCode("year"),
            custom: readCode("custom")
          },
          detailFormCodes: {
            income: readCode("income"),
            expense: readCode("expense")
          },
          subtitle: read('[data-fin-hdr-subtitle]')
        });
      };

      /** 報表期間（僅「本月」「本年」）的管理費應收、實收與達成率；其他期間回傳 null */
      const reportFees = function () {
        const r = state.report;
        if (r.preset !== "month" && r.preset !== "year") return null;
        const months = monthsOfRange(r.from, r.to);
        if (!months.length) return null;
        let due = 0;
        let received = 0;
        months.forEach(function (mm) {
          const s = feeSummary(mm);
          due += s.due;
          received += s.received;
        });
        return {
          due: due,
          received: received,
          rate: r.preset === "month" ? (due > 0 ? (received / due) * 100 : 0) : null,
          /* 月報表：管理費收繳統計五項明細（前期／預收以本月入帳日為判斷基準） */
          collection: r.preset === "month" ? feeCollectionStats(months[0]) : null
        };
      };

      /* ---------------- 資料篩選 ---------------- */

      const filterTx = function (kind) {
        const f = state.filters[kind] || {};
        const q = String(f.q || "").toLowerCase();
        return state.tx.filter(function (t) {
          if (kind === "expense" ? t.kind !== "expense" : t.kind === "expense") return false;
          if (f.month && String(t.date || "").slice(0, 7) !== f.month) return false;
          if (f.category && t.category !== f.category) return false;
          if (f.target && String(t.target || "") !== f.target) return false;
          const d = String(t.date || "");
          if (f.from && d < f.from) return false;
          if (f.to && d > f.to) return false;
          if (f.noBook && txBookId(t)) return false;
          if (q) {
            const hay = [t.date, t.category, t.target, t.receiptNo, t.note, t.method, (t.months || []).join("、")].join(" ").toLowerCase();
            if (hay.indexOf(q) === -1) return false;
          }
          return true;
        });
      };

      /** 帳本名稱（以帳本清單即時查得，查不到時退回紀錄上的快照名稱） */
      const bookNameOf = function (bookId, fallback) {
        const bk = state.books.find(function (x) { return x.id === bookId; });
        if (bk && bk.name) return bk.name;
        return String(fallback || "");
      };

      /** 財報明細所對應的帳本 ID（優先用 bookId，舊資料則以帳本名稱比對） */
      const txBookId = function (t) {
        if (!t) return "";
        const explicit = String(t.bookId || "");
        if (explicit) return explicit;
        const name = String(t.method || "");
        if (!name) return "";
        const bk = state.books.find(function (x) { return String(x.name || "") === name; });
        return bk ? String(bk.id) : "";
      };

      /** 財報明細換算為帳本流水（收入＝存入、支出＝提出） */
      const txFlowRows = function (bookId) {
        return state.tx.filter(function (t) { return txBookId(t) === bookId; })
          .map(function (t) {
            const isExpense = t.kind === "expense";
            return {
              id: "tx_" + t.id,
              txId: t.id,
              txKind: t.kind,
              bookId: bookId,
              bookName: bookNameOf(bookId, ""),
              fromTx: true,
              date: String(t.date || ""),
              summary: (isExpense ? "支出" : "收入") + "：" + String(t.category || "未分類") +
                (t.target ? "（" + t.target + "）" : ""),
              deposit: isExpense ? 0 : toNum(t.amount, 0),
              withdraw: isExpense ? toNum(t.amount, 0) : 0,
              note: String(t.note || "")
            };
          });
      };

      /** 該帳本全部紀錄（帳本紀錄＋財報明細，含全量計算的逐筆餘額，新到舊） */
      const bookAllRows = function (bookId) {
        const bk = state.books.find(function (x) { return x.id === bookId; });
        const opening = bk ? toNum(bk.openingBalance, 0) : 0;
        const bankRows = state.bank.filter(function (b) { return b.bookId === bookId; });
        return computeBookBalances(bankRows.concat(txFlowRows(bookId)), opening);
      };

      /** 指定帳本在目前篩選條件下的紀錄（新到舊） */
      const bookRecords = function (bookId) {
        const f = state.filters.bank || {};
        const q = String(f.q || "").toLowerCase();
        return bookAllRows(bookId).filter(function (b) {
          if (f.month && String(b.date || "").slice(0, 7) !== f.month) return false;
          if (q) {
            const hay = [b.date, b.summary, b.note].join(" ").toLowerCase();
            if (hay.indexOf(q) === -1) return false;
          }
          return true;
        });
      };

      /** 依關鍵字過濾帳本清單 */
      const filterBookList = function () {
        const f = state.filters.bank || {};
        const q = String(f.q || "").toLowerCase();
        if (!q) return state.books.slice();
        return state.books.filter(function (bk) {
          return [bk.name, bk.type, bk.note].join(" ").toLowerCase().indexOf(q) !== -1;
        });
      };

      /** 統計各帳本在指定月份（未指定則全期間）的期初、存入、提出、筆數與期末餘額 */
      const bookAgg = function (month) {
        const mm = String(month || "").trim();
        const map = {};
        state.books.forEach(function (bk) {
          map[bk.id] = {
            bookOpening: toNum(bk.openingBalance, 0),
            opening: toNum(bk.openingBalance, 0),
            inSum: 0,
            outSum: 0,
            count: 0,
            balance: 0
          };
        });
        /* 帳本紀錄＋指定收款方式的財報明細（收入＝存入、支出＝提出） */
        const rows = state.bank.slice();
        state.tx.forEach(function (t) {
          const bid = txBookId(t);
          if (!bid || !map[bid]) return;
          const isExpense = t.kind === "expense";
          rows.push({
            bookId: bid,
            date: String(t.date || ""),
            deposit: isExpense ? 0 : toNum(t.amount, 0),
            withdraw: isExpense ? toNum(t.amount, 0) : 0
          });
        });
        rows.forEach(function (r) {
          const m = map[r.bookId];
          if (!m) return;
          const d = String(r.date || "").slice(0, 7);
          if (mm && (!d || d >= mm)) return;
          m.opening += toNum(r.deposit, 0) - toNum(r.withdraw, 0);
        });
        rows.forEach(function (r) {
          const m = map[r.bookId];
          if (!m) return;
          if (mm && String(r.date || "").slice(0, 7) !== mm) return;
          m.inSum += toNum(r.deposit, 0);
          m.outSum += toNum(r.withdraw, 0);
          m.count += 1;
        });
        Object.keys(map).forEach(function (k) {
          const m = map[k];
          m.balance = m.opening + m.inSum - m.outSum;
        });
        return map;
      };

      const sumAmount = function (list) {
        return list.reduce(function (acc, t) { return acc + toNum(t.amount, 0); }, 0);
      };

      /* ---------------- 分頁籤 ---------------- */

      const renderTabs = function () {
        if (!subnavEl) return;
        subnavEl.innerHTML = TABS.map(function (t) {
          return '<button class="btn btn-sm ' + (state.tab === t.id ? "btn-primary" : "btn-ghost") +
            '" type="button" data-fin-tab="' + esc(t.id) + '">' + esc(t.label) + "</button>";
        }).join("");
        subnavEl.querySelectorAll("[data-fin-tab]").forEach(function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute("data-fin-tab");
            if (id === state.tab) return;
            state.tab = id;
            renderTabs();
            render();
          };
        });
      };

      /* ---------------- 主渲染 ---------------- */

      /* 量測費用面板「工具列＋子分頁＋統計」固定區高度，回寫為表頭 sticky 位移量，
         讓表頭黏在固定區下方、不被遮住（無固定區時清除變數） */
      const syncStickyOffset = function () {
        const page = container.querySelector(".fin-page");
        if (!page) return;
        const hd = page.querySelector(".fin-sticky-hd");
        if (!hd) {
          page.style.removeProperty("--fin-sticky-offset");
          return;
        }
        page.style.setProperty("--fin-sticky-offset", hd.offsetHeight + "px");
      };

      /* 上一次渲染的內容情境（分頁＋子分頁），用於判斷重繪後是否還原捲動位置 */
      let lastRenderCtx = "";

      const render = function () {
        /* 重繪會整個面板重建，先記下目前捲動位置，稍後還原（避免儲存後跳回頂端） */
        const renderCtx = String(state.tab || "") + "|" + (state.tab === "fees" ? String(state.feeSubTab || "") : "");
        const prevWrap = (function () {
          const page = container.querySelector(".fin-page");
          return page ? page.querySelector(".fin-table-wrap") : null;
        })();
        const prevTop = prevWrap ? prevWrap.scrollTop : 0;
        const prevLeft = prevWrap ? prevWrap.scrollLeft : 0;
        const restoreScroll = !!prevWrap && renderCtx === lastRenderCtx;

        renderTabs();
        const tabMeta = TABS.find(function (t) { return t.id === state.tab; }) || {};
        const tabTitle = tabMeta.label || "財報系統";
        const tabDesc = tabMeta.desc || "收入、支出、銀行往來與報表匯出";
        let body = "";
        if (state.tab === "overview") body = renderOverview();
        else if (state.tab === "income") body = renderTxPanel("income");
        else if (state.tab === "expense") body = renderTxPanel("expense");
        else if (state.tab === "bank") body = renderBankPanel();
        else if (state.tab === "unpaid") body = renderUnpaidPanel();
        else if (state.tab === "fees") body = renderFeesPanel();
        else if (state.tab === "report") body = renderReportPanel();
        else if (state.tab === "incomeCats") body = renderTargetPanel("income");
        else if (state.tab === "expenseCats") body = renderTargetPanel("expense");
        else body = renderSettingsPanel();

        /* 含固定工具列/統計區塊的面板：改為卡片填滿捲動區、表格在卡片內捲動 */
        const fit = body.indexOf("fin-sticky-hd") !== -1;
        container.innerHTML =
          '<section class="card fin-page' +
          (state.fullscreen ? " fin-fullscreen" : "") +
          (fit ? " fin-fit" : "") + '">' +
          '<div class="card-hd">' +
          '<div class="left">' +
          '<div class="chip" aria-hidden="true">' + iconSvg() + "</div>" +
          '<div style="min-width:0;">' +
          "<h2>財報系統</h2>" +
          "<p>" + esc(tabTitle) + "：" + esc(tabDesc) + "</p>" +
          "</div>" +
          "</div>" +
          '<div style="display:flex;gap:8px;align-items:center;flex-shrink:0;">' +
          (canWrite ? "" : '<span class="fin-tag" style="background:rgba(107,114,128,.12);color:#4b5563;">唯讀</span>') +
          '<button class="fin-fs-btn" type="button" data-fin-fullscreen="1" title="' +
          (state.fullscreen ? "結束全螢幕" : "全螢幕") + '" aria-label="' +
          (state.fullscreen ? "結束全螢幕" : "全螢幕") + '">' +
          (state.fullscreen ? fsExitSvg() : fsExpandSvg()) + "</button>" +
          "</div>" +
          "</div>" +
          '<div class="card-bd">' + body + "</div>" +
          "</section>";

        bindEvents();
        syncStickyOffset();

        /* 同一分頁重繪（如即時同步）時還原捲動位置，讓畫面停留在原列 */
        if (restoreScroll) {
          const wrap = container.querySelector(".fin-table-wrap");
          if (wrap) {
            wrap.scrollTop = prevTop;
            wrap.scrollLeft = prevLeft;
          }
        }
        lastRenderCtx = renderCtx;
      };

      /* ---------------- 財報面板（收入 / 支出共用） ---------------- */

      const renderTxPanel = function (kind) {
        const meta = KIND[kind];
        const f = state.filters[kind];
        const list = filterTx(kind);
        const cats = cfgList(CATEGORY_KEYS[kind] || "incomeCategories");
        /* 對象選項：由既有紀錄歸納，方便快速篩選特定住戶／廠商 */
        const targets = [];
        state.tx.forEach(function (t) {
          if (kind === "expense" ? t.kind !== "expense" : t.kind === "expense") return;
          const v = String(t.target || "").trim();
          if (v && targets.indexOf(v) === -1) targets.push(v);
        });
        targets.sort(function (a, b) { return a.localeCompare(b, "zh-Hant"); });
        const hasFilter = !!(f.month || f.category || f.target || f.from || f.to || f.q || f.noBook);
        return "" +
          '<div class="fin-sticky-hd">' +
          '<div class="fin-toolbar fin-toolbar-tx">' +
          '<div class="fin-tb-actions">' +
          (canWrite ? '<button class="btn btn-primary" type="button" data-fin-add="' + kind + '">＋ 新增' + esc(meta.label) + "</button>" : "") +
          '<details class="fin-filter">' +
          '<summary class="btn fin-filter-btn' + (hasFilter ? " is-active" : "") + '">篩選' + (hasFilter ? " •" : "") + "</summary>" +
          '<div class="fin-filter-panel">' +
          '<div class="field"><label>月份</label><input type="month" data-fin-filter="' + kind + '" data-fin-key="month" value="' + esc(f.month) + '"/></div>' +
          '<div class="field"><label>類別</label><select data-fin-filter="' + kind + '" data-fin-key="category">' +
          '<option value="">全部類別</option>' +
          cats.map(function (c) {
            return '<option value="' + esc(c) + '"' + (f.category === c ? " selected" : "") + ">" + esc(c) + "</option>";
          }).join("") +
          "</select></div>" +
          '<div class="field"><label>對象</label><select data-fin-filter="' + kind + '" data-fin-key="target">' +
          '<option value="">全部對象</option>' +
          targets.map(function (c) {
            return '<option value="' + esc(c) + '"' + (f.target === c ? " selected" : "") + ">" + esc(c) + "</option>";
          }).join("") +
          "</select></div>" +
          '<div class="field"><label>起始日期</label><input type="date" data-fin-filter="' + kind + '" data-fin-key="from" value="' + esc(f.from) + '"/></div>' +
          '<div class="field"><label>結束日期</label><input type="date" data-fin-filter="' + kind + '" data-fin-key="to" value="' + esc(f.to) + '"/></div>' +
          '<div class="field" style="flex:1 1 180px;position:relative;">' +
          '<label>關鍵字</label>' +
          '<input type="search" data-fin-filter="' + kind + '" data-fin-key="q" value="' + esc(f.q) + '" placeholder="類別 / 對象 / 單據 / 備註"/>' +
          "</div>" +
          "</div>" +
          "</details>" +
          '<details class="fin-menu">' +
          '<summary class="btn fin-menu-btn">更多操作</summary>' +
          '<div class="fin-menu-list">' +
          '<button class="fin-menu-item" type="button" data-fin-recurring="1">定期收支</button>' +
          (canWrite ? '<button class="fin-menu-item" type="button" data-fin-import-tx="' + kind + '">批次匯入</button>' : "") +
          '<button class="fin-menu-item" type="button" data-fin-export="' + kind + '">匯出 Excel</button>' +
          '<button class="fin-menu-item" type="button" data-fin-tx-pdf="' + kind + '">匯出 PDF</button>' +
          "</div>" +
          "</details>" +
          '<button class="btn btn-ghost" type="button" data-fin-print-tx="' + kind + '">列印</button>' +
          '<button class="btn btn-ghost" type="button" data-fin-clear="' + kind + '">清除</button>' +
          (canDelete && list.length
            ? '<label class="fin-sel-all"><input type="checkbox" data-fin-check-all="' + kind + '"/> 全選</label>' +
              '<button class="btn btn-danger" type="button" data-fin-del-sel="' + kind + '">刪除選取 (<span data-fin-sel-count="' + kind + '">0</span>)</button>'
            : "") +
          "</div>" +
          "</div>" +
          "</div>" +
          '<div class="fin-list" id="fin_list_' + kind + '">' + renderTxTable(kind, list) + "</div>";
      };

      const renderTxTable = function (kind, list) {
        const meta = KIND[kind];
        if (!list.length) {
          return '<div class="fin-table-wrap"><div class="fin-empty">尚無' + esc(meta.label) + '資料' +
            (canWrite ? "，可點擊「＋ 新增" + esc(meta.label) + "」建立第一筆。" : "。") + "</div></div>";
        }
        return '<div class="fin-table-wrap fin-cards"><table class="fin-table"><thead><tr>' +
          (canDelete ? '<th class="fin-check-col"><input type="checkbox" data-fin-check-all="' + kind + '" aria-label="全選"/></th>' : "") +
          "<th>日期</th><th>沖銷月份</th><th>類別</th><th>戶號</th><th>姓名</th><th>金額</th><th>收款方式</th><th>單據編號</th><th>備註</th>" +
          '<th style="text-align:left;">操作</th></tr></thead><tbody>' +
          list.map(function (t) {
            return "<tr>" +
              (canDelete ? '<td class="fin-check-col" data-label=""><input type="checkbox" data-fin-check="' + esc(t.id) + '" data-fin-check-kind="' + kind + '" aria-label="選取"/></td>' : "") +
              '<td data-label="日期">' + esc(t.date) + "</td>" +
              '<td data-label="沖銷月份">' + esc((t.months && t.months.length) ? t.months.join("、") : "—") + "</td>" +
              '<td data-label="類別"><span class="fin-tag" style="background:' + meta.bg + ";color:" + meta.color + ';">' + esc(t.category || "未分類") + "</span></td>" +
              (function (tu) {
                return '<td data-label="戶號">' + esc(tu.unit || "—") + "</td>" +
                  '<td data-label="姓名">' + esc(tu.name || "—") + "</td>";
              })(targetUnitNameOf(t.target)) +
              '<td class="num" data-label="金額" style="color:' + meta.color + ';">' + (kind === "expense" ? "-" : "+") + fmtMoney(t.amount) +
              (kind === "income" && toNum(t.discount, 0) > 0
                ? '<div style="font-size:calc(11px * var(--fs, 1));font-weight:800;color:#b91c1c;margin-top:2px;">折扣 ' + fmtMoney(t.discount) + '</div>'
                : "") + "</td>" +
              '<td data-label="收款方式">' + esc(t.method || "—") + "</td>" +
              '<td data-label="單據編號">' + (t.receiptNo ? esc(t.receiptNo) : "—") +
              (t.receiptImg ? ' <button class="btn btn-sm" type="button" data-fin-shot="' + esc(t.id) + '">看單據</button>' : "") +
              "</td>" +
              '<td data-label="備註">' + esc(t.note || "—") +
              (t.updatedBy || t.createdBy
                ? '<div style="margin-top:2px;font-size:calc(11px * var(--fs, 1));font-weight:700;color:#9ca3af;">最後修改：' +
                  esc(t.updatedBy || t.createdBy) + " " + esc(String(t.updatedAt || t.createdAt || "").slice(0, 16)) + "</div>"
                : "") +
              "</td>" +
              '<td data-label="操作"><div class="ops">' +
              (canWrite ? '<button class="btn btn-sm" type="button" data-fin-edit="' + esc(t.id) + '">編輯</button>' : "") +
              '<button class="btn btn-sm btn-ghost" type="button" data-fin-log="' + esc(t.id) + '">軌跡</button>' +
              (canDelete ? '<button class="btn btn-sm btn-danger" type="button" data-fin-del="' + esc(t.id) + '">刪除</button>' : "") +
              (!canWrite && !canDelete ? '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>' : "") +
              "</div></td>" +
              "</tr>";
          }).join("") +
          "</tbody></table></div>";
      };

      /* ---------------- 銀行面板（帳本列表 / 帳本明細） ---------------- */

      /** 依日期（舊→新）計算某帳本逐筆餘額，回傳新到舊排序的陣列 */
      const computeBookBalances = function (list, opening) {
        const asc = (Array.isArray(list) ? list.slice() : []).sort(function (a, b) {
          const c = String(a.date || "").localeCompare(String(b.date || ""));
          return c !== 0 ? c : String(a.id).localeCompare(String(b.id));
        });
        let running = toNum(opening, 0);
        asc.forEach(function (b) {
          running += toNum(b.deposit, 0) - toNum(b.withdraw, 0);
          b.balance = running;
        });
        return asc.slice().sort(function (a, b) {
          const c = String(b.date || "").localeCompare(String(a.date || ""));
          return c !== 0 ? c : String(b.id).localeCompare(String(a.id));
        });
      };

      const renderBankPanel = function () {
        const active = state.activeBookId
          ? state.books.find(function (bk) { return bk.id === state.activeBookId; })
          : null;
        return active ? renderBookDetail(active) : renderBookList();
      };

      /** 月份導覽列（預設當月，可往前／往後查看） */
      const renderMonthNav = function (month, hint, extraStyle) {
        const isCur = month === todayStr().slice(0, 7);
        return '<div class="field" style="gap:4px;' + (extraStyle || "") + '"><label>月份' + (hint ? "（" + esc(hint) + "）" : "") + "</label>" +
          '<div style="display:flex;align-items:center;gap:6px;">' +
          '<button class="btn btn-sm btn-ghost" type="button" data-fin-month-step="-1" title="上一月">‹ 上一月</button>' +
          '<input type="month" data-fin-filter="bank" data-fin-key="month" value="' + esc(month) + '" style="' + inputStyle + 'width:auto;"/>' +
          '<button class="btn btn-sm btn-ghost" type="button" data-fin-month-step="1" title="下一月">下一月 ›</button>' +
          (isCur ? "" : '<button class="btn btn-sm" type="button" data-fin-month-cur="1">回本月</button>') +
          "</div></div>";
      };

      /** 帳本列表 */
      const renderBookList = function () {
        const f = state.filters.bank;
        const month = String(f.month || "");
        const hasFilter = !!(f.q || (month && month !== todayStr().slice(0, 7)));
        const books = filterBookList();
        const agg = bookAgg(month);
        const balanceOf = function (bk) {
          const m = agg[bk.id];
          return m ? m.balance : toNum(bk.openingBalance, 0);
        };
        const totalBalance = state.books.reduce(function (a, bk) { return a + balanceOf(bk); }, 0);
        const monthIn = state.books.reduce(function (a, bk) { return a + (agg[bk.id] ? agg[bk.id].inSum : 0); }, 0);
        const monthOut = state.books.reduce(function (a, bk) { return a + (agg[bk.id] ? agg[bk.id].outSum : 0); }, 0);
        const typeCards = cfgList("bookTypes").map(function (t) {
          const sum = state.books.filter(function (bk) { return bk.type === t; })
            .reduce(function (a, bk) { return a + balanceOf(bk); }, 0);
          return statCard(t, fmtMoney(sum), "#1d4ed8");
        }).join("");
        return "" +
          '<div class="fin-stat-grid fin-stat-nowrap">' +
          statCard("帳本數", String(state.books.length), "#374151") +
          statCard("本月存入", fmtMoney(monthIn), "#15803d") +
          statCard("本月提出", fmtMoney(monthOut), "#b91c1c") +
          statCard("期末總餘額", fmtMoney(totalBalance), "#1d4ed8") +
          typeCards +
          "</div>" +
          '<div class="fin-toolbar fin-toolbar-tx">' +
          '<div class="fin-tb-actions">' +
          (canWrite ? '<button class="btn btn-primary" type="button" data-fin-add-book="1">＋ 新增帳本</button>' : "") +
          '<details class="fin-filter">' +
          '<summary class="btn fin-filter-btn' + (hasFilter ? " is-active" : "") + '">篩選' + (hasFilter ? " •" : "") + "</summary>" +
          '<div class="fin-filter-panel">' +
          renderMonthNav(month, "預設當月", "grid-column:1/-1;") +
          '<div class="field" style="grid-column:1/-1;"><label>關鍵字</label>' +
          '<input type="search" data-fin-filter="bank" data-fin-key="q" value="' + esc(f.q) + '" placeholder="帳本名稱 / 類型 / 備註"/></div>' +
          "</div>" +
          "</details>" +
          '<details class="fin-menu">' +
          '<summary class="btn fin-menu-btn">更多操作</summary>' +
          '<div class="fin-menu-list">' +
          '<button class="fin-menu-item" type="button" data-fin-export="bank">匯出 Excel</button>' +
          "</div>" +
          "</details>" +
          '<button class="btn btn-ghost" type="button" data-fin-clear="bank">清除</button>' +
          "</div>" +
          "</div>" +
          '<div id="fin_list_books">' + renderBookTable(books, agg) + "</div>";
      };

      const renderBookTable = function (books, agg) {
        if (!books.length) {
          return '<div class="fin-table-wrap"><div class="fin-empty">尚無帳本' +
            (canWrite ? "，可點擊「＋ 新增帳本」建立第一個帳本。" : "。") + "</div></div>";
        }
        return '<div class="fin-table-wrap fin-cards"><table class="fin-table"><thead><tr>' +
          "<th>帳本名稱</th><th>類型</th><th>期初餘額</th><th>存入</th><th>提出</th><th>期末餘額</th><th>筆數</th><th>備註</th>" +
          '<th style="text-align:left;">操作</th></tr></thead><tbody>' +
          books.map(function (bk) {
            const m = agg[bk.id] || { opening: 0, inSum: 0, outSum: 0, count: 0, balance: 0 };
            return "<tr>" +
              '<td data-label="帳本名稱">' + esc(bk.name || "未命名帳本") + "</td>" +
              '<td data-label="類型"><span class="fin-tag" style="background:rgba(29,78,216,.12);color:#1d4ed8;">' + esc(bk.type || "未分類") + "</span></td>" +
              '<td class="num" data-label="期初餘額">' + fmtMoney(m.opening) + "</td>" +
              '<td class="num" data-label="存入" style="color:#15803d;">' + (m.inSum ? fmtMoney(m.inSum) : "—") + "</td>" +
              '<td class="num" data-label="提出" style="color:#b91c1c;">' + (m.outSum ? fmtMoney(m.outSum) : "—") + "</td>" +
              '<td class="num" data-label="期末餘額" style="font-weight:900;">' + fmtMoney(m.balance) + "</td>" +
              '<td class="num" data-label="筆數">' + m.count + "</td>" +
              '<td data-label="備註">' + esc(bk.note || "—") + "</td>" +
              '<td data-label="操作"><div class="ops">' +
              '<button class="btn btn-sm btn-primary" type="button" data-fin-book-open="' + esc(bk.id) + '">檢視明細</button>' +
              (canWrite ? '<button class="btn btn-sm" type="button" data-fin-book-edit="' + esc(bk.id) + '">編輯</button>' : "") +
              (canDelete ? '<button class="btn btn-sm btn-danger" type="button" data-fin-book-del="' + esc(bk.id) + '">刪除</button>' : "") +
              (!canWrite && !canDelete ? '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>' : "") +
              "</div></td>" +
              "</tr>";
          }).join("") +
          "</tbody></table></div>";
      };

      /** 單一帳本的存入／提出明細 */
      const renderBookDetail = function (book) {
        const f = state.filters.bank;
        const month = String(f.month || "");
        const m = (bookAgg(month)[book.id]) ||
          { opening: toNum(book.openingBalance, 0), inSum: 0, outSum: 0, count: 0, balance: toNum(book.openingBalance, 0) };
        const list = bookRecords(book.id);
        return "" +
          '<div class="fin-toolbar">' +
          '<button class="btn btn-ghost" type="button" data-fin-book-back="1">← 回帳本列表</button>' +
          renderMonthNav(month, "預設當月") +
          '<div class="field" style="flex:1 1 160px;"><label>關鍵字</label>' +
          '<input type="search" data-fin-filter="bank" data-fin-key="q" value="' + esc(f.q) + '" placeholder="摘要 / 備註"/></div>' +
          '<button class="btn btn-ghost" type="button" data-fin-clear="bank">清除</button>' +
          (canWrite ? '<button class="btn btn-primary" type="button" data-fin-add="bank">＋ 新增紀錄</button>' : "") +
          '<button class="btn" type="button" data-fin-reconcile="' + esc(book.id) + '">對帳</button>' +
          '<button class="btn" type="button" data-fin-export="bank">匯出 Excel</button>' +
          "</div>" +
          '<div class="fin-hint" style="font-weight:900;color:#111827;">' +
          esc(book.name || "未命名帳本") +
          '<span class="fin-tag" style="margin-left:8px;background:rgba(29,78,216,.12);color:#1d4ed8;">' + esc(book.type || "未分類") + "</span>" +
          (book.note ? '<span style="margin-left:8px;font-weight:700;color:#6b7280;">' + esc(book.note) + "</span>" : "") +
          '<span style="margin-left:8px;font-weight:800;color:#6b7280;">檢視期間：' + esc(month || "全部期間") + "</span>" +
          "</div>" +
          '<div class="fin-stat-grid">' +
          statCard("期初餘額（該月）", fmtMoney(m.opening), "#6b7280") +
          statCard("存入合計", fmtMoney(m.inSum), "#15803d") +
          statCard("提出合計", fmtMoney(m.outSum), "#b91c1c") +
          statCard("期末餘額", fmtMoney(m.balance), "#1d4ed8") +
          "</div>" +
          '<div id="fin_list_bank">' + renderBookRecordsTable(list) + "</div>";
      };

      const renderBookRecordsTable = function (list) {
        if (!list.length) {
          const mth = String((state.filters.bank || {}).month || "");
          return '<div class="fin-table-wrap"><div class="fin-empty">' + (mth ? esc(mth) + " " : "") + "此帳本尚無紀錄" +
            (canWrite ? "，可點擊「＋ 新增紀錄」建立第一筆，或用「‹ 上一月」查看其他月份。" : "。") + "</div></div>";
        }
        return '<div class="fin-table-wrap fin-cards"><table class="fin-table"><thead><tr>' +
          "<th>日期</th><th>摘要</th><th>存入</th><th>提出</th><th>餘額</th><th>備註</th>" +
          '<th style="text-align:left;">操作</th></tr></thead><tbody>' +
          list.map(function (b) {
            const isTx = Boolean(b.fromTx);
            const inner = isTx
              ? '<button class="btn btn-sm" type="button" data-fin-jump="' + esc(b.txId) + '">開啟財報</button>' +
                (canWrite ? '<button class="btn btn-sm" type="button" data-fin-edit="' + esc(b.txId) + '">編輯</button>' : "") +
                (canDelete ? '<button class="btn btn-sm btn-danger" type="button" data-fin-del="' + esc(b.txId) + '">刪除</button>' : "")
              : (canWrite ? '<button class="btn btn-sm" type="button" data-fin-edit-bank="' + esc(b.id) + '">編輯</button>' : "") +
                (canDelete ? '<button class="btn btn-sm btn-danger" type="button" data-fin-del-bank="' + esc(b.id) + '">刪除</button>' : "");
            return "<tr>" +
              '<td data-label="日期">' + esc(b.date) + "</td>" +
              '<td data-label="摘要">' + (isTx
                ? '<button class="fin-tag" type="button" data-fin-jump="' + esc(b.txId) +
                  '" style="border:0;cursor:pointer;background:rgba(29,78,216,.12);color:#1d4ed8;margin-right:6px;" title="點擊跳回對應的財報紀錄">財報</button>'
                : "") +
              esc(b.summary || "—") + "</td>" +
              '<td class="num" data-label="存入" style="color:#15803d;">' + (toNum(b.deposit, 0) ? fmtMoney(b.deposit) : "—") + "</td>" +
              '<td class="num" data-label="提出" style="color:#b91c1c;">' + (toNum(b.withdraw, 0) ? fmtMoney(b.withdraw) : "—") + "</td>" +
              '<td class="num" data-label="餘額">' + fmtMoney(b.balance) + "</td>" +
              '<td data-label="備註">' + esc(b.note || "—") + "</td>" +
              '<td data-label="操作"><div class="ops">' + (inner || '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>') + "</div></td>" +
              "</tr>";
          }).join("") +
          "</tbody></table></div>";
      };

      /* ---------------- 總覽 ---------------- */

      const renderOverview = function () {
        const mm = todayStr().slice(0, 7);
        const monthTx = state.tx.filter(function (t) { return String(t.date || "").slice(0, 7) === mm; });
        const income = sumAmount(monthTx.filter(function (t) { return t.kind !== "expense"; }));
        const expense = sumAmount(monthTx.filter(function (t) { return t.kind === "expense"; }));
        const agg = bookAgg(mm);
        const totalBalance = state.books.reduce(function (a, bk) {
          const m = agg[bk.id];
          return a + (m ? m.balance : toNum(bk.openingBalance, 0));
        }, 0);

        const fee = feeSummary(mm);
        const collectRate = fee.due > 0 ? (fee.received / fee.due) * 100 : 0;
        /* 欠繳看板：連續欠繳月數 × 欠繳總額，支援排序以決定催收優先順序 */
        const board = arrearsBoard();
        const sortKey = String(state.arrearsSort || "owe");
        const sorted = board.slice().sort(function (a, b) {
          if (sortKey === "streak") return (b.streak - a.streak) || (b.owe - a.owe);
          if (sortKey === "months") return (b.months - a.months) || (b.owe - a.owe);
          if (sortKey === "due") return (b.due - a.due) || (b.owe - a.owe);
          if (sortKey === "unit") return String(a.unit || a.name).localeCompare(String(b.unit || b.name), "zh-Hant", { numeric: true });
          return (b.owe - a.owe) || (b.streak - a.streak);
        });
        const boardOwe = board.reduce(function (a, x) { return a + x.owe; }, 0);
        const boardDue = board.reduce(function (a, x) { return a + x.due; }, 0);
        const sortBtn = function (key, label) {
          const on = sortKey === key;
          return '<button class="btn btn-sm' + (on ? " btn-primary" : "") + '" type="button" data-fin-sort="' + key + '">' +
            label + (on ? " ▾" : "") + "</button>";
        };
        const boardRows = sorted.slice(0, 30).map(function (x) {
          return "<tr>" +
            '<td data-label="戶號">' + esc(x.unit || "—") + "</td>" +
            '<td data-label="姓名">' + esc(x.name || "—") + "</td>" +
            '<td class="num" data-label="當期應繳" style="color:#1d4ed8;font-weight:900;">' + fmtMoney(x.due) + "</td>" +
            '<td class="num" data-label="連續欠繳月數" style="color:#b45309;font-weight:900;">' + x.streak + " 個月</td>" +
            '<td class="num" data-label="欠繳期數">' + x.months + " 期</td>" +
            '<td class="num" data-label="欠繳總額" style="color:#b91c1c;font-weight:900;">' + fmtMoney(x.owe) + "</td>" +
            '<td data-label="最近欠繳月">' + esc(x.latest || "—") + "</td>" +
            "</tr>";
        }).join("");

        return "" +
          '<div class="fin-hint" style="font-weight:800;">統計期間：<b>' + esc(mm) + '</b>（當月）</div>' +
          '<div class="fin-stat-row">' +
          '<div class="fin-stat-grid">' +
          statCard("當月總收入", fmtMoney(income), "#15803d") +
          statCard("當月總支出", fmtMoney(expense), "#b91c1c") +
          statCard("當月淨額", fmtMoney(income - expense), income - expense >= 0 ? "#15803d" : "#b91c1c") +
          statCard("總餘額（帳本期末）", fmtMoney(totalBalance), "#1d4ed8") +
          "</div>" +
          '<div class="fin-stat-grid">' +
          statCard("管理費應收", fmtMoney(fee.due), "#374151") +
          statCard("管理費已收", fmtMoney(fee.received), "#15803d") +
          statCard("管理費未收", fmtMoney(fee.owe), fee.owe > 0 ? "#b91c1c" : "#374151") +
          statCard("收繳率", collectRate.toFixed(1) + "%", collectRate >= 100 ? "#15803d" : "#b45309") +
          "</div>" +
          "</div>" +
          "<h3 style=\"margin:6px 0 0;font-size:calc(14px * var(--fs, 1));\">欠繳看板（" + board.length + " 戶，欠繳合計 " + fmtMoney(boardOwe) + "，當期應繳合計 " + fmtMoney(boardDue) + "）</h3>" +
          '<div class="fin-hint" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">排序：' +
          sortBtn("owe", "欠繳總額") + sortBtn("streak", "連續欠繳月數") + sortBtn("months", "欠繳期數") + sortBtn("unit", "戶號") + sortBtn("due", "當期應繳") + "</div>" +
          '<div class="fin-table-wrap fin-cards"><table class="fin-table"><thead><tr>' +
          "<th>戶號</th><th>姓名</th><th>當期應繳</th><th>連續欠繳月數</th><th>欠繳期數</th><th>欠繳總額</th><th>最近欠繳月</th>" +
          "</tr></thead><tbody>" +
          (boardRows || '<tr><td colspan="7" class="fin-empty">' +
            (fee.due > 0 ? "目前無欠繳住戶。" : "尚未設定住戶管理費金額，請至「管理費」子分頁設定。") + "</td></tr>") +
          "</tbody></table></div>" +
          (board.length > 30 ? '<div class="fin-hint">僅列出前 30 戶，其餘請至「管理費」子分頁查看。</div>' : "");
      };

      /* ---------------- 欠費明細 ---------------- */

      /** 欠費明細：依目前篩選（關鍵字／費用名目）計算列與統計 */
      const unpaidData = function () {
        const mm = todayStr().slice(0, 7);
        const cats = [BASE_FEE_CAT].concat(cfgList("feeCategories")).filter(function (c, i, a) {
          return c && a.indexOf(c) === i;
        });
        const past = feeArrears();
        const idxNow = paidIndex(mm);
        const f = state.filters.unpaid || { q: "", cat: "" };
        const kw = String(f.q || "").trim().toLowerCase();
        const rows = state.residents.map(function (r) {
          const owe = {};
          cats.forEach(function (c) { owe[c] = 0; });
          /* 往月欠繳（逐月明細已含各費用名目） */
          (past[r.id] || []).forEach(function (it) {
            Object.keys(it.cats || {}).forEach(function (c) {
              owe[c] = toNum(owe[c], 0) + toNum(it.cats[c], 0);
            });
          });
          /* 當月未繳 */
          let monthOwe = 0;
          feeDueByCat(r, mm).forEach(function (c) {
            const got = Math.min(paidLookup(idxNow, c.category, r.label), c.amount);
            const left = c.amount - got;
            if (left > 0) monthOwe += left;
            owe[c.category] = toNum(owe[c.category], 0) + left;
          });
          const total = cats.reduce(function (a, c) { return a + toNum(owe[c], 0); }, 0);
          return {
            unitNo: String(r.unitNo || ""),
            unit: String(r.unit || ""),
            name: String(r.name || ""),
            label: String(r.label || ""),
            committee: Boolean(r.isCommittee),
            owe: owe,
            monthOwe: monthOwe,
            total: total
          };
        }).filter(function (x) { return x.total > 0; })
          .filter(function (x) {
            if (f.cat && toNum(x.owe[f.cat], 0) <= 0) return false;
            if (!kw) return true;
            const hay = [x.unitNo, x.unit, x.name, x.label].join(" ").toLowerCase();
            return hay.indexOf(kw) !== -1;
          });
        /* 依「編號」排序（數值優先、無編號者排最後，其次戶號、姓名） */
        const noNum = function (x) {
          const s = String(x.unitNo || "").trim();
          if (s === "") return null;
          const n = Number(s);
          return Number.isNaN(n) ? null : n;
        };
        rows.sort(function (a, b) {
          const an = noNum(a);
          const bn = noNum(b);
          if (an !== null && bn !== null && an !== bn) return an - bn;
          if ((an !== null) !== (bn !== null)) return an !== null ? -1 : 1;
          const au = String(a.unitNo || "");
          const bu = String(b.unitNo || "");
          if (au !== bu) return au.localeCompare(bu, "zh-Hant");
          const ua = String(a.unit || "");
          const ub = String(b.unit || "");
          if (ua !== ub) return ua.localeCompare(ub, "zh-Hant");
          return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant");
        });
        const catTotals = {};
        cats.forEach(function (c) { catTotals[c] = 0; });
        rows.forEach(function (x) {
          cats.forEach(function (c) { catTotals[c] += toNum(x.owe[c], 0); });
        });
        const grandTotal = rows.reduce(function (a, x) { return a + x.total; }, 0);
        const grandMonth = rows.reduce(function (a, x) { return a + x.monthOwe; }, 0);
        const grandPast = Math.max(0, grandTotal - grandMonth);
        return {
          mm: mm, cats: cats, rows: rows, catTotals: catTotals,
          grandTotal: grandTotal, grandMonth: grandMonth, grandPast: grandPast
        };
      };

      /** 欠費明細目前的篩選條件文字（供匯出／列印檔頭顯示） */
      const unpaidFilterLabel = function () {
        const f = state.filters.unpaid || {};
        const parts = [];
        if (f.cat) parts.push("費用名目：" + f.cat);
        const kw = String(f.q || "").trim();
        if (kw) parts.push("關鍵字：" + kw);
        return parts.join("　") || "全部住戶";
      };

      const unpaidStatsHtml = function (res) {
        return '<div class="fin-stat-grid">' +
          statCard("欠費戶數", String(res.rows.length), res.rows.length ? "#b91c1c" : "#374151") +
          statCard("欠費合計", fmtMoney(res.grandTotal), "#b91c1c") +
          statCard("其中當月未繳（" + res.mm + "）", fmtMoney(res.grandMonth), "#b45309") +
          statCard("其中往月欠繳", fmtMoney(res.grandPast), "#9f1c1c") +
          "</div>";
      };

      const unpaidTableHtml = function (res) {
        const cats = res.cats;
        const rows = res.rows;
        const head = "<tr><th>編號</th><th>住戶</th>" +
          cats.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
          '<th class="num">合計</th></tr>';
        const body = rows.map(function (x) {
          const nameHtml = esc(x.label || "未命名住戶") +
            (x.committee ? ' <span class="fin-tag" style="background:rgba(245,158,11,.16);color:#b45309;">委員</span>' : "");
          return "<tr>" +
            '<td data-label="編號">' + esc(x.unitNo || "—") + "</td>" +
            '<td data-label="住戶" style="font-weight:800;">' + nameHtml + "</td>" +
            cats.map(function (c) {
              const a = toNum(x.owe[c], 0);
              return '<td class="num" data-label="' + esc(c) + '"' + (a ? ' style="color:#b91c1c;font-weight:800;"' : "") + ">" +
                (a ? fmtMoney(a) : "—") + "</td>";
            }).join("") +
            '<td class="num" data-label="合計" style="font-weight:900;color:#b91c1c;">' + fmtMoney(x.total) + "</td>" +
            "</tr>";
        }).join("");
        const footRow = '<tr style="background:rgba(17,24,39,.04);font-weight:900;">' +
          '<td colspan="2">合計（' + rows.length + " 戶）</td>" +
          cats.map(function (c) { return '<td class="num">' + fmtMoney(res.catTotals[c]) + "</td>"; }).join("") +
          '<td class="num" style="color:#b91c1c;">' + fmtMoney(res.grandTotal) + "</td></tr>";
        return '<div class="fin-table-wrap fin-cards"><table class="fin-table"><thead>' + head + "</thead><tbody>" +
          (body || '<tr><td colspan="' + (cats.length + 3) + '" class="fin-empty">目前無欠費住戶。</td></tr>') +
          (rows.length ? footRow : "") +
          "</tbody></table></div>";
      };

      const renderUnpaidPanel = function () {
        const res = unpaidData();
        const f = state.filters.unpaid || { q: "", cat: "" };
        const hasFilter = !!(String(f.q || "").trim() || f.cat);
        const catOpts = res.cats.map(function (c) {
          return '<option value="' + esc(c) + '"' + (f.cat === c ? " selected" : "") + ">" + esc(c) + "</option>";
        }).join("");
        return "" +
          '<div class="fin-sticky-hd">' +
          '<div id="fin_unpaid_stats">' + unpaidStatsHtml(res) + "</div>" +
          '<div class="fin-toolbar fin-toolbar-tx">' +
          '<div class="fin-tb-actions">' +
          '<details class="fin-filter">' +
          '<summary class="btn fin-filter-btn' + (hasFilter ? " is-active" : "") + '">篩選' + (hasFilter ? " •" : "") + "</summary>" +
          '<div class="fin-filter-panel">' +
          '<div class="field"><label>費用名目</label><select data-fin-filter="unpaid" data-fin-key="cat">' +
          '<option value="">全部名目</option>' + catOpts + "</select></div>" +
          '<div class="field" style="grid-column:span 2;"><label>關鍵字</label>' +
          '<input type="search" data-fin-filter="unpaid" data-fin-key="q" value="' + esc(f.q) + '" placeholder="編號 / 戶號 / 姓名"/></div>' +
          "</div>" +
          "</details>" +
          '<details class="fin-menu">' +
          '<summary class="btn fin-menu-btn">更多操作</summary>' +
          '<div class="fin-menu-list">' +
          '<button class="fin-menu-item" type="button" data-fin-unpaid-xlsx="1">匯出 Excel</button>' +
          '<button class="fin-menu-item" type="button" data-fin-unpaid-pdf="1">匯出 PDF</button>' +
          "</div>" +
          "</details>" +
          '<button class="btn btn-ghost" type="button" data-fin-unpaid-print="1">列印</button>' +
          '<button class="btn btn-ghost" type="button" data-fin-clear="unpaid">清除</button>' +
          "</div>" +
          "</div>" +
          "</div>" +
          '<div id="fin_list_unpaid">' + unpaidTableHtml(res) + "</div>";
      };

      /** 欠費明細匯出／列印參數（依目前篩選結果） */
      const unpaidExportOpts = function (res) {
        return {
          communityName: cName,
          mm: res.mm,
          cats: res.cats,
          rows: res.rows,
          catTotals: res.catTotals,
          grandTotal: res.grandTotal,
          grandMonth: res.grandMonth,
          grandPast: res.grandPast,
          filterLabel: unpaidFilterLabel(),
          pdfHeader: pdfHeaderCfg(),
          exportedBy: String(context.name || "").trim()
        };
      };

      /** 欠費明細：匯出 Excel（依目前篩選結果） */
      const exportUnpaidExcel = function () {
        const res = unpaidData();
        if (!res.rows.length) { toast("目前沒有符合條件的欠費資料", true); return; }
        const XLSX = window.XLSX;
        if (!XLSX) { toast("Excel 元件尚未載入，請稍後再試", true); return; }
        const header = ["編號", "戶號", "姓名"].concat(res.cats).concat(["合計"]);
        const bodyRows = res.rows.map(function (x) {
          return [String(x.unitNo || ""), String(x.unit || ""), String(x.label || "")]
            .concat(res.cats.map(function (c) { return toNum(x.owe[c], 0); }))
            .concat([toNum(x.total, 0)]);
        });
        const totalRow = ["合計", String(res.rows.length) + " 戶", ""]
          .concat(res.cats.map(function (c) { return toNum(res.catTotals[c], 0); }))
          .concat([toNum(res.grandTotal, 0)]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header].concat(bodyRows).concat([totalRow])), "欠費明細");
        XLSX.writeFile(wb, sanitizeFilename(cName) + "_財報系統_欠費明細_" + sanitize(res.mm) + "_" + todayStr() + ".xlsx");
        toast("已匯出 Excel");
      };

      /* ---------------- 管理費 ---------------- */

      /* 費用總覽：彙整每位住戶 × 每個費用名目的金額、實收與欠繳 */
      const feeOverviewData = function () {
        const cats = cfgList("feeCategories").slice();
        const allCats = [BASE_FEE_CAT].concat(cats);
        const mm = todayStr().slice(0, 7);
        const idx = paidIndex(mm);
        const arrears = feeArrears();
        const residentRows = state.residents.map(function (r) {
          const amounts = {};
          let total = 0;
          let collected = 0;
          allCats.forEach(function (catName) {
            let amount = 0;
            if (catName === BASE_FEE_CAT) {
              const f = feeOf(r.id);
              amount = f ? toNum(f.amount, 0) : 0;
            } else {
              const it = extraItemOf(r.id, catName);
              amount = it ? toNum(it.amount, 0) : 0;
            }
            amounts[catName] = amount;
            total += amount;
            const got = paidLookup(idx, catName, r.label);
            collected += Math.min(got, amount);
          });
          const owes = (arrears[r.id] || []).length > 0 || (total > 0 && collected < total);
          return { r: r, amounts: amounts, total: total, collected: collected, owes: owes };
        });
        const ovNoNum = function (r) {
          const s = String(r.unitNo || "").trim();
          if (s === "") return null;
          const n = Number(s);
          return Number.isNaN(n) ? null : n;
        };
        residentRows.sort(function (a, b) {
          const an = ovNoNum(a.r), bn = ovNoNum(b.r);
          if (an !== null && bn !== null && an !== bn) return an - bn;
          if ((an !== null) !== (bn !== null)) return an !== null ? -1 : 1;
          const au = String(a.r.unitNo || ""), bu = String(b.r.unitNo || "");
          if (au !== bu) return au.localeCompare(bu, "zh-Hant");
          return String(a.r.label || "").localeCompare(String(b.r.label || ""), "zh-Hant");
        });
        const grandTotal = residentRows.reduce(function (a, x) { return a + x.total; }, 0);
        const grandCollected = residentRows.reduce(function (a, x) { return a + x.collected; }, 0);
        const unpaidCount = residentRows.filter(function (x) { return x.owes; }).length;
        return {
          allCats: allCats, rows: residentRows, mm: mm,
          grandTotal: grandTotal, grandCollected: grandCollected, unpaidCount: unpaidCount
        };
      };

      /* 費用面板：住戶列是否符合搜尋關鍵字（編號／戶號／姓名） */
      const feeOverviewMatches = function (x, q) {
        if (!q) return true;
        /* 總覽列為 { r: 住戶 }；管理費／自訂名目列為扁平物件 */
        const r = x.r || x;
        const hay = [String(r.unitNo || ""), String(r.unit || ""), String(r.label || ""), String(r.name || "")]
          .join(" ").toLowerCase();
        return hay.indexOf(q) !== -1;
      };

      /* 費用總覽：依指定住戶列產生表格（表頭＋住戶列＋合計列） */
      const feeOverviewTableHtml = function (allCats, rows, q) {
        const catTotals = {};
        allCats.forEach(function (c) { catTotals[c] = 0; });
        rows.forEach(function (x) { allCats.forEach(function (c) { catTotals[c] += x.amounts[c]; }); });
        const grandTotal = rows.reduce(function (a, x) { return a + x.total; }, 0);
        const head = "<tr><th>編號</th><th>住戶</th>" +
          allCats.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
          '<th class="num">合計</th></tr>';
        const body = rows.map(function (x) {
          const nameHtml = esc(x.r.label || "未命名住戶") +
            (x.r.isCommittee ? ' <span class="fin-tag" style="background:rgba(245,158,11,.16);color:#b45309;">委員</span>' : "");
          return '<tr' + (x.owes ? ' style="background:#fee2e2;"' : "") + ">" +
            '<td data-label="編號">' + esc(x.r.unitNo || "—") + "</td>" +
            '<td data-label="住戶" style="font-weight:800;">' + nameHtml + "</td>" +
            allCats.map(function (c) {
              const a = x.amounts[c];
              return '<td class="num' + (canWrite ? " fin-fee-cell" : "") + '" data-label="' + esc(c) + '"' +
                (canWrite ? ' data-fin-fee-cell="1" data-user-id="' + esc(x.r.id) + '" data-cat="' + esc(c) + '" title="點擊可編輯"' : "") +
                ">" + (a ? fmtMoney(a) : "—") + "</td>";
            }).join("") +
            '<td class="num" data-label="合計" style="font-weight:900;color:#15803d;">' + (x.total ? fmtMoney(x.total) : "—") + "</td>" +
            "</tr>";
        }).join("");
        const emptyRow = '<tr><td colspan="' + (allCats.length + 3) + '" class="fin-empty">' +
          (q ? "找不到符合的住戶。" : "此社區尚無住戶帳號。") + "</td></tr>";
        const footRow = '<tr style="background:rgba(17,24,39,.04);font-weight:900;">' +
          '<td colspan="2">合計（' + rows.length + " 戶）</td>" +
          allCats.map(function (c) { return '<td class="num">' + fmtMoney(catTotals[c]) + "</td>"; }).join("") +
          '<td class="num" style="color:#15803d;">' + fmtMoney(grandTotal) + "</td>" +
          "</tr>";
        return '<table class="fin-table"><thead>' + head + "</thead><tbody>" +
          (rows.length ? body : emptyRow) + footRow + "</tbody></table>";
      };

      /* 管理費／自訂名目子分頁：彙整住戶列與統計 */
      const feeListData = function (isBase, active) {
        const mm = todayStr().slice(0, 7);
        const idx = paidIndex(mm);
        const arrears = feeArrears();
        const prevMonth = prevMonthStr();
        const rows = state.residents.map(function (r) {
          let amount = 0;
          let startMonth = "";
          let note = "";
          if (isBase) {
            const f = feeOf(r.id);
            amount = f ? toNum(f.amount, 0) : 0;
            startMonth = feeStartMonth(r.id);
            note = f ? String(f.note || "") : "";
          } else {
            const it = extraItemOf(r.id, active);
            amount = it ? toNum(it.amount, 0) : 0;
            startMonth = it ? extraStartMonth(it) : "";
            note = it ? String(it.note || "") : "";
          }
          return {
            id: r.id,
            unit: String(r.unit || ""),
            unitNo: String(r.unitNo || ""),
            name: String(r.name || ""),
            committee: Boolean(r.isCommittee),
            amount: amount,
            startMonth: startMonth,
            note: note,
            got: paidLookup(idx, active, r.label)
          };
        });
        /* 依「編號」排序（數值優先、無編號者排最後，其次戶號、姓名） */
        const unitNoNum = function (x) {
          const s = String(x.unitNo || "").trim();
          if (s === "") return null;
          const n = Number(s);
          return Number.isNaN(n) ? null : n;
        };
        rows.sort(function (a, b) {
          const an = unitNoNum(a);
          const bn = unitNoNum(b);
          if (an !== null && bn !== null && an !== bn) return an - bn;
          if ((an !== null) !== (bn !== null)) return an !== null ? -1 : 1;
          const au = String(a.unitNo || "");
          const bu = String(b.unitNo || "");
          if (au !== bu) return au.localeCompare(bu, "zh-Hant");
          const ua = String(a.unit || "");
          const ub = String(b.unit || "");
          if (ua !== ub) return ua.localeCompare(ub, "zh-Hant");
          return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant");
        });
        /* 欠繳戶判定（管理費＝含往月欠繳或本月未繳；自訂名目＝本月未繳） */
        const owedOf = function (x) {
          return isBase
            ? ((arrears[x.id] || []).length > 0 || (x.amount > 0 && x.got < x.amount))
            : (x.amount > 0 && x.got < x.amount);
        };
        const total = rows.reduce(function (a, x) { return a + x.amount; }, 0);
        const setCount = rows.filter(function (x) { return x.amount > 0; }).length;
        const collected = rows.reduce(function (a, x) { return a + Math.min(x.got, x.amount); }, 0);
        const unpaidCount = rows.filter(owedOf).length;
        const noticeMap = noticeByResident();
        return {
          mm: mm, idx: idx, arrears: arrears, prevMonth: prevMonth, rows: rows,
          noticeMap: noticeMap, owedOf: owedOf, total: total, setCount: setCount,
          collected: collected, unpaidCount: unpaidCount,
          amountLabel: isBase ? "每月管理費" : "每月" + active
        };
      };

      /* 管理費／自訂名目子分頁：依指定住戶列產生表格（表頭＋住戶列） */
      const feeListTableHtml = function (data, isBase, active, showParking, rows) {
        const amountLabel = data.amountLabel;
        const body = rows.map(function (x) {
          let ops;
          if (isBase) {
            /* 上月管理費未繳 → 提供「通知」按鈕（隔月 1 日起顯示） */
            const list = data.arrears[x.id] || [];
            const overdue = list.some(function (a) { return a.month === data.prevMonth; });
            const rec = data.noticeMap[x.id];
            const notifiedTag = rec
              ? '<span class="fin-tag" style="background:rgba(21,128,61,.14);color:#15803d;" title="最近通知：' +
                esc(rec.notifiedAt || rec.issuedAt || "") + '">已通知 ' + esc(noticeDayLabel(rec)) + "</span>"
              : "";
            const noticeBtn = overdue
              ? '<button class="btn btn-sm fin-btn-notice" type="button" data-fin-fee-notice="' + esc(x.id) + '">通知</button>'
              : "";
            ops = (canWrite
              ? '<button class="btn btn-sm btn-primary" type="button" data-fin-fee-edit="' + esc(x.id) + '">' +
                (x.amount > 0 ? "編輯" : "設定") + "</button>" +
                (x.amount > 0 && canDelete ? '<button class="btn btn-sm btn-danger" type="button" data-fin-fee-del="' + esc(x.id) + '">清除</button>' : "")
              : '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>') + noticeBtn + notifiedTag;
          } else {
            ops = canWrite
              ? '<button class="btn btn-sm btn-primary" type="button" data-fin-fee-item-edit="' + esc(x.id) +
                '" data-fin-fee-item-cat="' + esc(active) + '">' + (x.amount > 0 ? "編輯" : "設定") + "</button>" +
                (x.amount > 0 && canDelete
                  ? '<button class="btn btn-sm btn-danger" type="button" data-fin-fee-item-del="' + esc(x.id) +
                    '" data-fin-fee-item-cat="' + esc(active) + '">清除</button>'
                  : "")
              : '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>';
          }
          const parkHtml = showParking ? parkingCellOf(x.id, active) : "";
          /* 欠繳戶：整列顯示淺紅色底色 */
          return '<tr' + (data.owedOf(x) ? ' style="background:#fee2e2;"' : "") + ">" +
            '<td data-label="編號">' + esc(x.unitNo || "—") + "</td>" +
            '<td data-label="戶號">' + esc(x.unit || "—") + "</td>" +
            '<td data-label="姓名">' + esc(x.name || "—") +
            (x.committee ? ' <span class="fin-tag" style="background:rgba(245,158,11,.16);color:#b45309;">委員</span>' : "") + "</td>" +
            '<td class="num" data-label="' + esc(amountLabel) + '" style="font-weight:900;">' + (x.amount ? fmtMoney(x.amount) : "未設定") + "</td>" +
            '<td class="num" data-label="開始月份">' + esc(x.startMonth || "—") + "</td>" +
            '<td class="num" data-label="本月已繳" style="color:#15803d;">' + (x.got ? fmtMoney(x.got) : "—") + "</td>" +
            (showParking ? '<td data-label="車位編號">' + parkHtml + "</td>" : "") +
            '<td data-label="備註">' + esc(x.note || "—") + "</td>" +
            '<td data-label="操作"><div class="ops">' + ops + "</div></td>" +
            "</tr>";
        }).join("");
        const emptyMsg = state.feeQ
          ? "找不到符合的住戶。"
          : "此社區尚無住戶帳號。住戶需先於住戶造冊建立帳號後才會顯示於此。";
        return '<table class="fin-table"><thead><tr>' +
          '<th>編號</th><th>戶號</th><th>姓名</th><th>' + esc(amountLabel) + "</th><th>開始月份</th><th>本月已繳</th>" +
          (showParking ? "<th>車位編號</th>" : "") +
          "<th>備註</th>" +
          '<th style="text-align:left;">操作' +
          (isBase ? "" : ' <button class="btn btn-sm' + (showParking ? " btn-primary" : "") + '" type="button" data-fin-fee-parking="1" data-fin-fee-parking-cat="' + esc(active) + '" title="選擇要帶入的車位類別（來源：車位管理）">⚙</button>') +
          "</th></tr></thead><tbody>" +
          (body || '<tr><td colspan="' + (showParking ? 9 : 8) + '" class="fin-empty">' + emptyMsg + "</td></tr>") +
          "</tbody></table>";
      };

      const renderFeesPanel = function () {
        /* 子分頁：overview＝總覽（所有費用名目加總）；base＝管理費；其餘為社區自訂費用名目 */
        const cats = cfgList("feeCategories").slice();
        const sub = String(state.feeSubTab || "base");
        const isOverview = sub === "overview";
        const isBase = !isOverview && (sub === "base" || cats.indexOf(sub) === -1);
        const active = isBase ? BASE_FEE_CAT : sub;
        /* 是否顯示「車位編號」欄位（資料來源：車位管理各子分頁，設定子分頁除外；依所選類別帶入）
           僅於自訂費用名目子分頁顯示；「管理費」子分頁不使用此設定。各子分頁設定各自獨立。 */
        const parkingSel = parkingSelOf(active);
        const showParking = !isBase && parkingSel.length > 0;

        /* 子分頁列：總覽｜管理費｜各費用名目｜新增項目 */
        const subBtn = function (key, label) {
          const on = (key === "overview" && isOverview) ||
            (key === "base" && isBase) ||
            (key !== "base" && key !== "overview" && key === active);
          return '<button class="btn btn-sm' + (on ? " btn-primary" : "") + '" type="button" data-fin-fee-subtab="' +
            esc(key) + '">' + esc(label) + "</button>";
        };
        const subBar = '<div class="fin-toolbar" style="gap:6px;flex-wrap:wrap;align-items:center;">' +
          subBtn("overview", "總覽") +
          subBtn("base", "管理費") +
          cats.map(function (c) { return subBtn(c, c); }).join("") +
          (canWrite ? '<button class="btn btn-sm" type="button" data-fin-fee-cat-manage="1">＋ 新增／管理項目</button>' : "") +
          '<button class="btn btn-sm btn-warning" type="button" data-fin-fee-pdf="1" title="匯出目前子分頁為 A4 PDF（直式，含預覽）">匯出 PDF</button>' +
          "</div>";

        /* 總覽：依「各住戶」分開列出其所有費用名目金額，並逐戶加總（橫列＝住戶、直欄＝費用名目） */
        if (isOverview) {
          const data = feeOverviewData();
          const q = String(state.feeQ || "").trim().toLowerCase();
          const shown = q ? data.rows.filter(function (x) { return feeOverviewMatches(x, q); }) : data.rows;
          return "" +
            '<div class="fin-sticky-hd">' +
            '<div class="fin-stat-grid">' +
            statCard("住戶數", String(data.rows.length), "#374151") +
            statCard("費用名目數", String(data.allCats.length), "#1d4ed8") +
            statCard("每月應收合計", fmtMoney(data.grandTotal), "#15803d") +
            statCard("本月已收（" + data.mm + "）", fmtMoney(data.grandCollected), "#b45309") +
            statCard("欠繳戶數", String(data.unpaidCount), data.unpaidCount > 0 ? "#b91c1c" : "#374151") +
            "</div>" +
            '<div class="fin-toolbar" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">' +
            '<div class="fin-hint" style="font-weight:800;">各住戶所有費用名目分開列出與加總（橫列＝住戶，直欄＝費用名目）。</div>' +
            '<div style="flex:1 1 200px;max-width:280px;">' +
            '<input type="search" data-fin-fee-q="1" value="' + esc(state.feeQ || "") + '" placeholder="搜尋 編號／戶號／姓名" style="' + inputStyle + '"/>' +
            "</div>" +
            "</div>" +
            subBar +
            "</div>" +
            '<div class="fin-table-wrap fin-cards" id="fin_fee_overview">' +
            feeOverviewTableHtml(data.allCats, shown, q) +
            "</div>";
        }

        /* 管理費／自訂名目：彙整住戶列與統計，依搜尋關鍵字篩選後產生表格 */
        const listData = feeListData(isBase, active);
        const lq = String(state.feeQ || "").trim().toLowerCase();
        const listShown = lq ? listData.rows.filter(function (x) { return feeOverviewMatches(x, lq); }) : listData.rows;

        const hintText = isBase
          ? "住戶名單由住戶造冊帳號自動帶入；每月管理費金額可個別設定。"
          : "「" + esc(active) + "」為社區自訂費用名目，僅對需要的住戶設定金額；未設定者不列入應收。";
        const batchBtns = isBase
          ? '<button class="btn btn-sm btn-ghost" type="button" style="white-space:nowrap;flex:0 0 auto;" data-fin-fee-import="1">批次匯入</button>' +
            '<button class="btn btn-sm btn-ghost" type="button" style="white-space:nowrap;flex:0 0 auto;" data-fin-notice-batch="1">批次催收通知</button>' +
            '<button class="btn btn-sm btn-primary" type="button" style="white-space:nowrap;flex:0 0 auto;" data-fin-fee-batch="1">批次產生管理費收入</button>'
          : '<button class="btn btn-sm btn-ghost" type="button" style="white-space:nowrap;flex:0 0 auto;" data-fin-fee-import="1" data-fin-fee-import-cat="' + esc(active) + '">批次匯入</button>' +
            '<button class="btn btn-sm btn-primary" type="button" style="white-space:nowrap;flex:0 0 auto;" data-fin-fee-batch="1" data-fin-fee-batch-cat="' +
            esc(active) + '">批次產生' + esc(active) + "收入</button>";
        const lastCard = isBase
          ? statCard("欠繳戶數", String(listData.unpaidCount), "#b91c1c")
          : statCard("本月未收", fmtMoney(Math.max(0, listData.total - listData.collected)), (listData.total - listData.collected) > 0 ? "#b91c1c" : "#374151");

        return "" +
          '<div class="fin-sticky-hd">' +
          '<div class="fin-stat-grid">' +
          statCard("住戶數", String(listData.rows.length), "#374151") +
          statCard("已設定戶數", String(listData.setCount), "#1d4ed8") +
          statCard("每月應收合計", fmtMoney(listData.total), "#15803d") +
          statCard("本月已收（" + listData.mm + "）", fmtMoney(listData.collected), "#b45309") +
          lastCard +
          "</div>" +
          '<div class="fin-toolbar" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">' +
          '<div class="fin-hint" style="font-weight:800;">' + hintText + "</div>" +
          '<div style="display:flex;gap:8px;flex-wrap:nowrap;align-items:center;justify-content:flex-end;">' +
          (canWrite ? batchBtns : "") +
          '<div style="flex:0 1 220px;min-width:160px;">' +
          '<input type="search" data-fin-fee-q="1" value="' + esc(state.feeQ || "") + '" placeholder="搜尋 編號／戶號／姓名" style="' + inputStyle + '"/>' +
          "</div>" +
          "</div>" +
          "</div>" +
          subBar +
          "</div>" +
          '<div class="fin-table-wrap fin-cards" id="fin_fee_list">' +
          feeListTableHtml(listData, isBase, active, showParking, listShown) +
          "</div>";
      };

      /** 依目前費用子分頁（總覽／管理費／自訂費用名目）組 A4 直式 PDF 並開啟預覽 */
      const exportFeeSubTabPdf = function () {
        const mm = todayStr().slice(0, 7);
        const idx = paidIndex(mm);
        const cats = cfgList("feeCategories").slice();
        const sub = String(state.feeSubTab || "base");
        const isOverview = sub === "overview";
        const isBase = !isOverview && (sub === "base" || cats.indexOf(sub) === -1);
        const active = isBase ? BASE_FEE_CAT : sub;
        const subTabLabel = isOverview ? "總覽" : (isBase ? "管理費" : active);
        const common = {
          communityName: cName,
          subTabLabel: subTabLabel,
          month: mm,
          pdfHeader: pdfHeaderCfg(),
          exportedBy: String(context.name || "").trim(),
          watermark: cName
        };
        if (isOverview) {
          const allCats = [BASE_FEE_CAT].concat(cats);
          const residentRows = state.residents.map(function (r) {
            const amounts = {};
            let total = 0;
            allCats.forEach(function (catName) {
              let amount = 0;
              if (catName === BASE_FEE_CAT) {
                const f = feeOf(r.id);
                amount = f ? toNum(f.amount, 0) : 0;
              } else {
                const it = extraItemOf(r.id, catName);
                amount = it ? toNum(it.amount, 0) : 0;
              }
              amounts[catName] = amount;
              total += amount;
            });
            return { label: r.label, committee: !!r.isCommittee, unitNo: r.unitNo, amounts: amounts, total: total };
          });
          const ovNoNum = function (x) {
            const s = String(x.unitNo || "").trim();
            if (s === "") return null;
            const n = Number(s);
            return Number.isNaN(n) ? null : n;
          };
          residentRows.sort(function (a, b) {
            const an = ovNoNum(a);
            const bn = ovNoNum(b);
            if (an !== null && bn !== null && an !== bn) return an - bn;
            if ((an !== null) !== (bn !== null)) return an !== null ? -1 : 1;
            return String(a.label || "").localeCompare(String(b.label || ""), "zh-Hant");
          });
          const catTotals = {};
          allCats.forEach(function (c) { catTotals[c] = 0; });
          let grandTotal = 0;
          residentRows.forEach(function (x) {
            allCats.forEach(function (c) { catTotals[c] += x.amounts[c]; });
            grandTotal += x.total;
          });
          return Export.feeSheetToPdf(Object.assign({}, common, {
            mode: "overview",
            title: "各住戶費用彙總表",
            cats: allCats,
            residents: residentRows,
            catTotals: catTotals,
            grandTotal: grandTotal
          }));
        }
        const showParking = parkingSelOf(active).length > 0;
        const rows = state.residents.map(function (r) {
          let amount = 0;
          let startMonth = "";
          let note = "";
          if (isBase) {
            const f = feeOf(r.id);
            amount = f ? toNum(f.amount, 0) : 0;
            startMonth = feeStartMonth(r.id);
            note = f ? String(f.note || "") : "";
          } else {
            const it = extraItemOf(r.id, active);
            amount = it ? toNum(it.amount, 0) : 0;
            startMonth = it ? extraStartMonth(it) : "";
            note = it ? String(it.note || "") : "";
          }
          const parking = showParking
            ? itemSpacesOf(r.id, active).map(spaceLabelOf).filter(Boolean).join("、")
            : "";
          return {
            unitNo: String(r.unitNo || ""),
            unit: String(r.unit || ""),
            name: String(r.name || ""),
            committee: !!r.isCommittee,
            amount: amount,
            startMonth: startMonth,
            got: paidLookup(idx, active, r.label),
            note: note,
            parking: parking
          };
        });
        const unitNoNum = function (x) {
          const s = String(x.unitNo || "").trim();
          if (s === "") return null;
          const n = Number(s);
          return Number.isNaN(n) ? null : n;
        };
        rows.sort(function (a, b) {
          const an = unitNoNum(a);
          const bn = unitNoNum(b);
          if (an !== null && bn !== null && an !== bn) return an - bn;
          if ((an !== null) !== (bn !== null)) return an !== null ? -1 : 1;
          const au = String(a.unitNo || "");
          const bu = String(b.unitNo || "");
          if (au !== bu) return au.localeCompare(bu, "zh-Hant");
          const ua = String(a.unit || "");
          const ub = String(b.unit || "");
          if (ua !== ub) return ua.localeCompare(ub, "zh-Hant");
          return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant");
        });
        const total = rows.reduce(function (a, x) { return a + x.amount; }, 0);
        const setCount = rows.filter(function (x) { return x.amount > 0; }).length;
        const collected = rows.reduce(function (a, x) { return a + Math.min(x.got, x.amount); }, 0);
        return Export.feeSheetToPdf(Object.assign({}, common, {
          mode: "list",
          title: isBase ? "住戶管理費清單" : (active + "清單"),
          rows: rows,
          amountLabel: isBase ? "每月管理費" : ("每月" + active),
          showParking: showParking,
          total: total,
          setCount: setCount,
          collected: collected
        }));
      };

      const openFeeModal = function (userId) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const r = state.residents.find(function (x) { return x.id === userId; });
        if (!r) { toast("找不到該住戶", true); return; }
        const f = feeOf(userId);
        const cur = {
          amount: f ? toNum(f.amount, 0) : "",
          startMonth: f ? String(f.startMonth || "") : "",
          note: f ? String(f.note || "") : ""
        };
        const startDefault = String(cur.startMonth || "");
        const m = openModal({
          title: "管理費設定",
          width: "min(92vw, 480px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div style="padding:10px 12px;border-radius:12px;background:rgba(17,24,39,.04);font-weight:800;font-size:calc(13px * var(--fs, 1));">' +
            esc((r.unit || "未填戶號") + "　" + (r.name || "未命名住戶")) + "</div>" +
            field("每月管理費金額 *", '<input type="number" min="0" step="1" id="fin_fee_amount" value="' + esc(cur.amount) + '" style="' + inputStyle + '"/>') +
            field("開始月份（起算月份）", '<div style="display:flex;gap:8px;align-items:center;">' +
              '<input type="month" id="fin_fee_start" value="' + esc(startDefault) + '" style="' + inputStyle + 'flex:1;"/>' +
              '<button class="btn btn-ghost btn-sm" type="button" id="fin_fee_start_clear" style="white-space:nowrap;">清除</button>' +
              "</div>" + '<div class="fin-hint" style="margin-top:4px;">留空＝採用「設定」子分頁的統一預設' + (defaultFeeStart() ? "（目前：" + esc(defaultFeeStart()) + "）" : "（目前未設定，不限制）") + "。</div>") +
            field("備註", '<input id="fin_fee_note" value="' + esc(cur.note) + '" style="' + inputStyle + '" placeholder="例如：含車位清潔費"/>') +
            '<div id="fin_fee_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_fee_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_fee_save">儲存</button>'
        });
        if (!m.modal) return;
        const errEl = m.modal.querySelector("#fin_fee_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const cancelBtn = m.modal.querySelector("#fin_fee_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };
        /* 「清除」：可取消開始月份（留空） */
        const clearStart = m.modal.querySelector("#fin_fee_start_clear");
        if (clearStart) clearStart.onclick = function () {
          const el = m.modal.querySelector("#fin_fee_start");
          if (el) el.value = "";
        };
        const saveBtn = m.modal.querySelector("#fin_fee_save");
        if (saveBtn) saveBtn.onclick = function () {
          const raw = String((m.modal.querySelector("#fin_fee_amount") || {}).value || "").trim();
          const amount = toNum(raw, NaN);
          if (!raw || !Number.isFinite(amount) || amount < 0) { showErr("請填寫有效的金額（≥ 0）"); return; }
          saveBtn.disabled = true;
          saveBtn.textContent = "儲存中…";
          Model.saveFee(db, cid, {
            userId: userId,
            unit: r.unit,
            name: r.name,
            amount: amount,
            startMonth: String((m.modal.querySelector("#fin_fee_start") || {}).value || "").trim(),
            note: String((m.modal.querySelector("#fin_fee_note") || {}).value || "").trim()
          }, { uid: context.uid, name: context.name }).then(function () {
            m.close();
            toast("已儲存管理費");
          }).catch(function (e) {
            saveBtn.disabled = false;
            saveBtn.textContent = "儲存";
            showErr("儲存失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      const removeFee = function (userId) {
        const r = state.residents.find(function (x) { return x.id === userId; });
        const who = r ? ((r.unit ? r.unit + " " : "") + (r.name || "")) : "此住戶";
        confirmDialog({
          title: "清除管理費設定",
          message: "確定要清除「" + who + "」的管理費金額嗎？",
          okText: "確認清除"
        }).then(function (ok) {
          if (!ok) return;
          Model.removeFee(db, cid, userId).then(function () {
            toast("已清除");
          }).catch(function (e) {
            toast("清除失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
          });
        });
      };

      /** 寫入某住戶於指定名目的金額設定（保留該住戶其他名目的設定；未帶入的欄位沿用原值） */
      const saveFeeItem = function (userId, category, payload) {
        const cat = String(category || "").trim();
        const r = state.residents.find(function (x) { return x.id === userId; });
        const prev = extraItemOf(userId, cat);
        const p = payload || {};
        const items = extraItemsOf(userId).map(function (it) { return Object.assign({}, it); });
        const next = {
          category: cat,
          amount: (p.amount != null) ? toNum(p.amount, 0) : (prev ? toNum(prev.amount, 0) : 0),
          startMonth: (p.startMonth != null) ? String(p.startMonth).trim() : (prev ? String(prev.startMonth || "") : ""),
          note: (p.note != null) ? String(p.note).trim() : (prev ? String(prev.note || "") : ""),
          spaces: Array.isArray(p.spaces) ? p.spaces.slice()
            : (prev && Array.isArray(prev.spaces) ? prev.spaces.slice() : [])
        };
        const at = items.findIndex(function (it) { return String(it.category || "") === cat; });
        if (at >= 0) items[at] = next;
        else items.push(next);
        return Model.saveFeeExtra(db, cid, {
          userId: userId,
          unit: r ? String(r.unit || "") : "",
          name: r ? String(r.name || "") : "",
          items: items
        }, { uid: context.uid, name: context.name });
      };

      /** 費用總覽表格：點擊金額儲存格即可直接編輯（僅具寫入權限時） */
      const startInlineFeeEdit = function (td) {
        if (!canWrite || td.getAttribute("data-fin-editing") === "1") return;
        const userId = td.getAttribute("data-user-id");
        const cat = td.getAttribute("data-cat");
        const r = state.residents.find(function (x) { return x.id === userId; });
        if (!r || !cat) return;
        const isBase = cat === BASE_FEE_CAT;
        const prevItem = isBase ? feeOf(userId) : extraItemOf(userId, cat);
        const curNum = prevItem ? toNum(prevItem.amount, 0) : 0;
        const prevHtml = td.innerHTML;
        /* 輸入框初始內容與目前顯示一致：非零顯示千分位（如 2,035），零顯示為空（對應「—」） */
        const curText = curNum ? fmtMoney(curNum) : "";
        td.setAttribute("data-fin-editing", "1");
        td.innerHTML = '<input type="text" inputmode="numeric" autocomplete="off" class="fin-cell-input" value="' + esc(curText) + '"/>';
        const input = td.querySelector("input");
        if (!input) { td.removeAttribute("data-fin-editing"); return; }
        input.focus();
        input.select();
        let done = false;
        const restore = function () {
          td.innerHTML = prevHtml;
          td.removeAttribute("data-fin-editing");
        };
        const finish = function (save) {
          if (done) return;
          done = true;
          const raw = String(input.value || "").trim();
          if (!save) { restore(); return; }
          /* 空值視為 0；其餘去除千分位後解析 */
          const amount = raw === "" ? 0 : toNum(raw, NaN);
          if (!Number.isFinite(amount) || amount < 0) {
            toast("請輸入有效的金額（≥ 0）", true);
            restore();
            return;
          }
          if (amount === curNum) { restore(); return; }
          const p = isBase
            ? Model.saveFee(db, cid, {
                userId: userId,
                unit: r.unit,
                name: r.name,
                amount: amount,
                startMonth: prevItem ? String(prevItem.startMonth || "") : "",
                note: prevItem ? String(prevItem.note || "") : ""
              }, { uid: context.uid, name: context.name })
            : saveFeeItem(userId, cat, { amount: amount });
          p.then(function () {
            toast("已更新金額");
            td.innerHTML = amount ? esc(fmtMoney(amount)) : "—";
            td.removeAttribute("data-fin-editing");
          }).catch(function (e) {
            restore();
            toast("更新失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
          });
        };
        input.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); finish(true); }
          else if (e.key === "Escape") { e.preventDefault(); finish(false); }
        });
        input.addEventListener("blur", function () { finish(true); });
      };

      /** 綁定費用總覽金額儲存格的點擊編輯 */
      const bindFeeCells = function () {
        container.querySelectorAll("[data-fin-fee-cell]").forEach(function (td) {
          td.onclick = function () { startInlineFeeEdit(td); };
        });
      };

      /** 綁定管理費／自訂名目列表的列內按鈕（局部重繪後需重新綁定） */
      const bindFeeListActions = function () {
        container.querySelectorAll("[data-fin-fee-edit]").forEach(function (btn) {
          btn.onclick = function () { openFeeModal(btn.getAttribute("data-fin-fee-edit")); };
        });
        container.querySelectorAll("[data-fin-fee-del]").forEach(function (btn) {
          btn.onclick = function () { removeFee(btn.getAttribute("data-fin-fee-del")); };
        });
        container.querySelectorAll("[data-fin-fee-notice]").forEach(function (btn) {
          btn.onclick = function () { openFeeNoticeModal(btn.getAttribute("data-fin-fee-notice")); };
        });
        container.querySelectorAll("[data-fin-fee-parking]").forEach(function (btn) {
          btn.onclick = function (e) {
            if (e) e.stopPropagation();
            openParkingMenu(btn, btn.getAttribute("data-fin-fee-parking-cat") || "");
          };
        });
        container.querySelectorAll("[data-fin-fee-item-edit]").forEach(function (btn) {
          btn.onclick = function () {
            openFeeItemModal(btn.getAttribute("data-fin-fee-item-edit"), btn.getAttribute("data-fin-fee-item-cat"));
          };
        });
        container.querySelectorAll("[data-fin-fee-item-del]").forEach(function (btn) {
          btn.onclick = function () {
            removeFeeItem(btn.getAttribute("data-fin-fee-item-del"), btn.getAttribute("data-fin-fee-item-cat"));
          };
        });
      };

      /** 費用總覽：依搜尋關鍵字即時更新表格（僅重建表格，保留輸入框焦點） */
      const refreshFeeOverview = function () {
        const wrap = container.querySelector("#fin_fee_overview");
        if (!wrap) return;
        const data = feeOverviewData();
        const q = String(state.feeQ || "").trim().toLowerCase();
        const shown = q ? data.rows.filter(function (x) { return feeOverviewMatches(x, q); }) : data.rows;
        wrap.innerHTML = feeOverviewTableHtml(data.allCats, shown, q);
        bindFeeCells();
      };

      /** 管理費／自訂名目列表：依搜尋關鍵字即時更新表格（僅重建表格，保留輸入框焦點） */
      const refreshFeeList = function () {
        const wrap = container.querySelector("#fin_fee_list");
        if (!wrap) return;
        const cats = cfgList("feeCategories").slice();
        const sub = String(state.feeSubTab || "base");
        const isBase = !(sub === "overview") && (sub === "base" || cats.indexOf(sub) === -1);
        const active = isBase ? BASE_FEE_CAT : sub;
        const showParking = !isBase && parkingSelOf(active).length > 0;
        const listData = feeListData(isBase, active);
        const lq = String(state.feeQ || "").trim().toLowerCase();
        const listShown = lq ? listData.rows.filter(function (x) { return feeOverviewMatches(x, lq); }) : listData.rows;
        wrap.innerHTML = feeListTableHtml(listData, isBase, active, showParking, listShown);
        bindFeeListActions();
      };

      /** 每戶的額外費用名目金額設定 Modal（比照管理費：金額＋開始月份＋備註） */
      const openFeeItemModal = function (userId, category) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const cat = String(category || "").trim();
        if (!cat) { toast("找不到費用名目", true); return; }
        const r = state.residents.find(function (x) { return x.id === userId; });
        if (!r) { toast("找不到該住戶", true); return; }
        const it = extraItemOf(userId, cat);
        const cur = {
          amount: it ? toNum(it.amount, 0) : "",
          startMonth: it ? String(it.startMonth || "") : "",
          note: it ? String(it.note || "") : ""
        };
        const startDefault = String(cur.startMonth || "");
        /* 車位編號：清單來源為「車位管理」中本子分頁所選類別的全部車位（可單選或複選） */
        const pickCats = (function () {
          const sel = parkingSelOf(cat);
          return sel.length ? sel : parkingCategories();
        })();
        const modalSpaces = (it && Array.isArray(it.spaces)) ? it.spaces.slice() : [];
        const spacesBox =
          '<div style="display:grid;gap:6px;">' +
          '<div style="font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;">車位編號（來源：車位管理，可單選或複選）</div>' +
          '<div id="fin_fee_item_spaces" data-fin-space-pick-modal="1" title="點選可挑選車位編號（來源：車位管理）" style="cursor:pointer;border:1px dashed rgba(17,24,39,.18);border-radius:12px;padding:8px 10px;min-height:38px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;"></div>' +
          "</div>";
        const m = openModal({
          title: cat + "設定",
          width: "min(92vw, 480px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div style="padding:10px 12px;border-radius:12px;background:rgba(17,24,39,.04);font-weight:800;font-size:calc(13px * var(--fs, 1));">' +
            esc((r.unit || "未填戶號") + "　" + (r.name || "未命名住戶")) + "</div>" +
            spacesBox +
            field("每月" + cat + "金額 *", '<input type="number" min="0" step="1" id="fin_fee_item_amount" value="' + esc(cur.amount) + '" style="' + inputStyle + '"/>') +
            field("開始月份（起算月份）", '<div style="display:flex;gap:8px;align-items:center;">' +
              '<input type="month" id="fin_fee_item_start" value="' + esc(startDefault) + '" style="' + inputStyle + 'flex:1;"/>' +
              '<button class="btn btn-ghost btn-sm" type="button" id="fin_fee_item_start_clear" style="white-space:nowrap;">清除</button>' +
              "</div>" + '<div class="fin-hint" style="margin-top:4px;">留空＝採用「設定」子分頁的統一預設' + (defaultFeeStart() ? "（目前：" + esc(defaultFeeStart()) + "）" : "（目前未設定，不限制）") + "。</div>") +
            field("備註", '<input id="fin_fee_item_note" value="' + esc(cur.note) + '" style="' + inputStyle + '"/>') +
            '<div id="fin_fee_item_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_fee_item_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_fee_item_save">儲存</button>'
        });
        if (!m.modal) return;
        const errEl = m.modal.querySelector("#fin_fee_item_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const cancelBtn = m.modal.querySelector("#fin_fee_item_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };
        /* 「清除」：可取消開始月份（留空） */
        const clearStart = m.modal.querySelector("#fin_fee_item_start_clear");
        if (clearStart) clearStart.onclick = function () {
          const el = m.modal.querySelector("#fin_fee_item_start");
          if (el) el.value = "";
        };
        /* 按鈕開啟車位挑選器，完成後更新顯示（儲存時一併寫入費用名目的 spaces 欄位） */
        const spacesEl = m.modal.querySelector("#fin_fee_item_spaces");
        const renderSpacesTags = function () {
          if (!spacesEl) return;
          spacesEl.innerHTML = modalSpaces.length
            ? modalSpaces.map(function (id) {
                return '<span class="fin-tag" style="background:rgba(29,78,216,.12);color:#1d4ed8;">' + esc(spaceLabelOf(id)) + "</span>";
              }).join("")
            : '<span style="color:#9ca3af;font-weight:700;font-size:calc(12px * var(--fs, 1));">尚未選擇</span>';
        };
        renderSpacesTags();
        const pickBtn = m.modal.querySelector("[data-fin-space-pick-modal]");
        if (pickBtn) pickBtn.onclick = function (e) {
          if (e) e.stopPropagation();
          openSpacePicker(pickBtn, pickCats, modalSpaces, function (arr) {
            modalSpaces.length = 0;
            Array.prototype.push.apply(modalSpaces, arr);
            renderSpacesTags();
          });
        };
        const saveBtn = m.modal.querySelector("#fin_fee_item_save");
        if (saveBtn) saveBtn.onclick = function () {
          const raw = String((m.modal.querySelector("#fin_fee_item_amount") || {}).value || "").trim();
          const amount = toNum(raw, NaN);
          if (!raw || !Number.isFinite(amount) || amount < 0) { showErr("請填寫有效的金額（≥ 0）"); return; }
          saveBtn.disabled = true;
          saveBtn.textContent = "儲存中…";
          saveFeeItem(userId, cat, {
            amount: amount,
            startMonth: String((m.modal.querySelector("#fin_fee_item_start") || {}).value || "").trim(),
            note: String((m.modal.querySelector("#fin_fee_item_note") || {}).value || "").trim(),
            spaces: modalSpaces.slice()
          }).then(function () {
            m.close();
            toast("已儲存" + cat);
          }).catch(function (e) {
            saveBtn.disabled = false;
            saveBtn.textContent = "儲存";
            showErr("儲存失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      /** 清除某住戶於指定名目的金額設定 */
      const removeFeeItem = function (userId, category) {
        const cat = String(category || "").trim();
        if (!cat) return;
        const r = state.residents.find(function (x) { return x.id === userId; });
        const who = r ? ((r.unit ? r.unit + " " : "") + (r.name || "")) : "此住戶";
        confirmDialog({
          title: "清除" + cat + "設定",
          message: "確定要清除「" + who + "」的" + cat + "金額嗎？",
          okText: "確認清除"
        }).then(function (ok) {
          if (!ok) return;
          const items = extraItemsOf(userId).filter(function (it) { return String(it.category || "") !== cat; })
            .map(function (it) { return Object.assign({}, it); });
          Model.saveFeeExtra(db, cid, {
            userId: userId,
            unit: r ? String(r.unit || "") : "",
            name: r ? String(r.name || "") : "",
            items: items
          }, { uid: context.uid, name: context.name }).then(function () {
            toast("已清除");
          }).catch(function (e) {
            toast("清除失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
          });
        });
      };

      /** 將所有住戶於舊名目的設定改用新名目（改名時同步） */
      const renameExtraItems = function (oldCat, newCat) {
        const jobs = [];
        state.feeExtras.forEach(function (rec) {
          if (!rec.items.some(function (it) { return String(it.category || "") === oldCat; })) return;
          const items = rec.items.map(function (it) {
            return String(it.category || "") === oldCat ? Object.assign({}, it, { category: newCat }) : Object.assign({}, it);
          });
          jobs.push(Model.saveFeeExtra(db, cid, { userId: rec.userId, unit: rec.unit, name: rec.name, items: items }, { uid: context.uid, name: context.name }));
        });
        return Promise.all(jobs);
      };

      /** 移除所有住戶於指定名目的設定（刪除名目時同步） */
      const purgeExtraItems = function (cat) {
        const jobs = [];
        state.feeExtras.forEach(function (rec) {
          if (!rec.items.some(function (it) { return String(it.category || "") === cat; })) return;
          const items = rec.items.filter(function (it) { return String(it.category || "") !== cat; })
            .map(function (it) { return Object.assign({}, it); });
          jobs.push(Model.saveFeeExtra(db, cid, { userId: rec.userId, unit: rec.unit, name: rec.name, items: items }, { uid: context.uid, name: context.name }));
        });
        return Promise.all(jobs);
      };

      /** 管理自訂費用名目：新增、改名、刪除、調整順序（改名／刪除會同步更新各住戶設定） */
      const openFeeCatModal = function () {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        let editIdx = -1;
        const m = openModal({
          title: "費用名目管理",
          width: "min(94vw, 640px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">新增的項目會成為「管理費」分頁內的子分頁，可分別設定各住戶的金額（例如：汽車車位清潔費、機車車位清潔費、其他費用）。</div>' +
            '<div style="display:flex;gap:8px;align-items:flex-end;">' +
            '<div style="flex:1;">' + field("新增名目", '<input id="fin_fee_cat_input" style="' + inputStyle + '" placeholder="例如：汽車車位清潔費"/>') + "</div>" +
            '<button class="btn btn-primary" type="button" id="fin_fee_cat_add" style="height:42px;">新增</button>' +
            "</div>" +
            '<div id="fin_fee_cat_list"></div>' +
            "</div>",
          footerHtml: '<button class="btn btn-ghost" type="button" id="fin_fee_cat_close">關閉</button>'
        });
        if (!m.modal) return;
        const listEl = m.modal.querySelector("#fin_fee_cat_list");
        const inputEl = m.modal.querySelector("#fin_fee_cat_input");
        const paint = function () {
          const list = cfgList("feeCategories").slice();
          if (!listEl) return;
          if (!list.length) {
            listEl.innerHTML = '<div class="fin-hint">目前尚無自訂名目，請於上方輸入名稱後按「新增」。</div>';
            return;
          }
          listEl.innerHTML = '<div class="fin-table-wrap"><table class="fin-table"><thead><tr>' +
            '<th>名目</th><th style="text-align:left;">操作</th></tr></thead><tbody>' +
            list.map(function (c, i) {
              if (i === editIdx) {
                return "<tr>" +
                  '<td><input id="fin_fee_cat_edit" value="' + esc(c) + '" style="' + inputStyle + '"/></td>' +
                  '<td><div class="ops">' +
                  '<button class="btn btn-sm btn-primary" type="button" data-cat-save="' + i + '">確定</button>' +
                  '<button class="btn btn-sm" type="button" data-cat-cancel="1">取消</button>' +
                  "</div></td></tr>";
              }
              return "<tr>" +
                "<td>" + esc(c) + "</td>" +
                '<td><div class="ops">' +
                '<button class="btn btn-sm" type="button" data-cat-move="' + i + '" data-dir="-1"' + (i === 0 ? " disabled" : "") + ">↑</button>" +
                '<button class="btn btn-sm" type="button" data-cat-move="' + i + '" data-dir="1"' + (i === list.length - 1 ? " disabled" : "") + ">↓</button>" +
                '<button class="btn btn-sm" type="button" data-cat-rename="' + i + '">改名</button>' +
                '<button class="btn btn-sm btn-danger" type="button" data-cat-del="' + i + '">刪除</button>' +
                "</div></td></tr>";
            }).join("") +
            "</tbody></table></div>";
          listEl.querySelectorAll("[data-cat-move]").forEach(function (btn) {
            btn.onclick = function () {
              const i = Number(btn.getAttribute("data-cat-move"));
              const dir = Number(btn.getAttribute("data-dir"));
              const arr = cfgList("feeCategories").slice();
              const t = i + dir;
              if (t < 0 || t >= arr.length) return;
              const tmp = arr[i];
              arr[i] = arr[t];
              arr[t] = tmp;
              const next = currentConfig();
              next.feeCategories = arr;
              saveConfig(next, "已調整順序");
              paint();
            };
          });
          listEl.querySelectorAll("[data-cat-rename]").forEach(function (btn) {
            btn.onclick = function () { editIdx = Number(btn.getAttribute("data-cat-rename")); paint(); };
          });
          listEl.querySelectorAll("[data-cat-cancel]").forEach(function (btn) {
            btn.onclick = function () { editIdx = -1; paint(); };
          });
          listEl.querySelectorAll("[data-cat-save]").forEach(function (btn) {
            btn.onclick = function () {
              const i = Number(btn.getAttribute("data-cat-save"));
              const arr = cfgList("feeCategories").slice();
              const oldName = arr[i];
              const input = listEl.querySelector("#fin_fee_cat_edit");
              const v = String((input || {}).value || "").trim();
              if (!v) { toast("請輸入名稱", true); return; }
              if (v === oldName) { editIdx = -1; paint(); return; }
              if (arr.indexOf(v) !== -1) { toast("「" + v + "」已存在", true); return; }
              arr[i] = v;
              const next = currentConfig();
              next.feeCategories = arr;
              editIdx = -1;
              saveConfig(next, "已更新為「" + v + "」");
              renameExtraItems(oldName, v).catch(function (e) {
                console.warn("[finance] rename fee items failed", e);
                toast("名目已更新，但部分住戶設定同步失敗", true);
              });
              paint();
            };
          });
          listEl.querySelectorAll("[data-cat-del]").forEach(function (btn) {
            btn.onclick = function () {
              const i = Number(btn.getAttribute("data-cat-del"));
              const arr = cfgList("feeCategories").slice();
              const c = arr[i];
              if (c == null) return;
              const used = state.feeExtras.reduce(function (a, rec) {
                return a + rec.items.filter(function (it) { return String(it.category || "") === c; }).length;
              }, 0);
              confirmDialog({
                title: "刪除費用名目",
                message: "確定要刪除名目「" + c + "」嗎？" +
                  (used ? ("目前有 " + used + " 戶已設定，將一併清除這些設定。") : "既有收入紀錄不會被刪除。"),
                okText: "確認刪除"
              }).then(function (ok) {
                if (!ok) return;
                const arr2 = cfgList("feeCategories").slice();
                const idx2 = arr2.indexOf(c);
                if (idx2 < 0) return;
                arr2.splice(idx2, 1);
                const next = currentConfig();
                next.feeCategories = arr2;
                if (String(state.feeSubTab || "") === c) state.feeSubTab = "base";
                saveConfig(next, "已刪除「" + c + "」");
                purgeExtraItems(c).catch(function (e) { console.warn("[finance] purge fee items failed", e); });
                paint();
              });
            };
          });
        };
        const doAdd = function () {
          const v = String((inputEl || {}).value || "").trim();
          if (!v) { toast("請輸入名稱", true); return; }
          const arr = cfgList("feeCategories").slice();
          if (arr.indexOf(v) !== -1) { toast("「" + v + "」已存在", true); return; }
          arr.push(v);
          const next = currentConfig();
          next.feeCategories = arr;
          saveConfig(next, "已新增「" + v + "」");
          if (inputEl) inputEl.value = "";
          paint();
        };
        const addBtn = m.modal.querySelector("#fin_fee_cat_add");
        if (addBtn) addBtn.onclick = doAdd;
        if (inputEl) inputEl.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); doAdd(); }
        });
        const closeBtn = m.modal.querySelector("#fin_fee_cat_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
        paint();
      };

      /** 批次產生指定月份的管理費／名目收入紀錄（已存在者自動略過） */
      const openFeeBatchModal = function (presetCat) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const feeCats = cfgList("feeCategories").slice();
        const incomeCats = cfgList("incomeCategories");
        const baseCat = incomeCats.indexOf("管理費") !== -1 ? "管理費" : (incomeCats[0] || "管理費");
        const bookOpts = state.books.filter(function (bk) { return String(bk.name || "").trim(); });
        const startMonth = todayStr().slice(0, 7);
        const preset = String(presetCat || "").trim();
        const initMode = (preset && feeCats.indexOf(preset) !== -1) ? preset : "base";

        const modeLabel = function (mode) {
          return mode === "base" ? "管理費" : mode;
        };

        const previewOf = function (mm, mode) {
          const idx = paidIndex(mm);
          const isBase = mode === "base";
          const cat = isBase ? "管理費" : mode;
          const rows = state.residents.map(function (r) {
            let amount = 0;
            let start = "";
            if (isBase) {
              const f = feeOf(r.id);
              amount = f ? toNum(f.amount, 0) : 0;
              start = feeStartMonth(r.id);
            } else {
              const it = extraItemOf(r.id, mode);
              amount = it ? toNum(it.amount, 0) : 0;
              start = it ? extraStartMonth(it) : "";
            }
            const blocked = amount <= 0 || Boolean(start && mm < start);
            const got = paidLookup(idx, cat, r.label);
            return {
              label: String(r.label || ""),
              unit: String(r.unit || ""),
              name: String(r.name || ""),
              amount: amount,
              blocked: blocked,
              exists: !blocked && got > 0
            };
          });
          return { rows: rows, todo: rows.filter(function (x) { return !x.blocked && !x.exists; }) };
        };

        const m = openModal({
          title: "批次產生費用收入",
          width: "min(94vw, 760px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">選擇費用名目後，依「管理費」分頁內該名目設定的住戶金額，一次建立指定月份的應收紀錄；該月已有紀錄的住戶會自動略過，不會重複建立。</div>' +
            '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;">' +
            field("費用名目 *", '<select id="fin_fee_batch_mode" style="' + inputStyle + '">' +
              '<option value="base">管理費</option>' +
              feeCats.map(function (c) {
                return '<option value="' + esc(c) + '"' + (c === initMode ? " selected" : "") + ">" + esc(c) + "</option>";
              }).join("") +
              "</select>") +
            field("月份 *", '<input type="month" id="fin_fee_batch_month" value="' + esc(startMonth) + '" style="' + inputStyle + '"/>') +
            field("認列日期 *", '<input type="date" id="fin_fee_batch_date" value="' + esc(todayStr()) + '" style="' + inputStyle + '"/>') +
            "</div>" +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("收入科目 *", '<input id="fin_fee_batch_cat" list="fin_fee_batch_cats" value="' + esc(initMode === "base" ? baseCat : initMode) + '" style="' + inputStyle + '"/>' +
              '<datalist id="fin_fee_batch_cats">' + incomeCats.map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join("") + "</datalist>") +
            field("存入帳本", '<select id="fin_fee_batch_book" style="' + inputStyle + '">' +
              '<option value="">未指定</option>' +
              bookOpts.map(function (bk) {
                return '<option value="' + esc(bk.id) + '">' + esc(bk.name) + (bk.type ? "（" + esc(bk.type) + "）" : "") + "</option>";
              }).join("") + "</select>") +
            "</div>" +
            '<div id="fin_fee_batch_summary" class="fin-stat-grid"></div>' +
            '<div id="fin_fee_batch_list"></div>' +
            '<div id="fin_fee_batch_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_fee_batch_cancel">關閉</button>' +
            '<button class="btn btn-primary" type="button" id="fin_fee_batch_ok">產生紀錄</button>'
        });
        if (!m.modal) return;

        const errEl = m.modal.querySelector("#fin_fee_batch_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const listEl = m.modal.querySelector("#fin_fee_batch_list");
        const sumEl = m.modal.querySelector("#fin_fee_batch_summary");
        const okBtn = m.modal.querySelector("#fin_fee_batch_ok");
        const monthInput = m.modal.querySelector("#fin_fee_batch_month");
        const modeSel = m.modal.querySelector("#fin_fee_batch_mode");
        const catInput = m.modal.querySelector("#fin_fee_batch_cat");
        const curMode = function () { return String((modeSel || {}).value || "base") || "base"; };

        const paint = function () {
          const mm = String((monthInput || {}).value || "").trim() || startMonth;
          const mode = curMode();
          const p = previewOf(mm, mode);
          const amtLabel = mode === "base" ? "每月管理費" : "每月" + mode;
          if (sumEl) {
            sumEl.innerHTML = statCard("將產生筆數", String(p.todo.length), "#15803d") +
              statCard("將產生金額", fmtMoney(p.todo.reduce(function (a, x) { return a + x.amount; }, 0)), "#0f766e") +
              statCard("已略過（已有紀錄）", String(p.rows.filter(function (x) { return x.exists; }).length), "#b45309") +
              statCard("未設定金額／未起算", String(p.rows.filter(function (x) { return x.blocked; }).length), "#6b7280");
          }
          if (listEl) {
            listEl.innerHTML = '<div class="fin-table-wrap"><table class="fin-table"><thead><tr>' +
              "<th>戶號</th><th>姓名</th><th>" + esc(amtLabel) + "</th><th>狀態</th></tr></thead><tbody>" +
              (p.rows.length ? p.rows.map(function (x) {
                const tag = x.blocked
                  ? '<span class="fin-tag" style="background:rgba(107,114,128,.12);color:#4b5563;">未設定金額／未起算</span>'
                  : (x.exists
                    ? '<span class="fin-tag" style="background:rgba(245,158,11,.16);color:#b45309;">已有紀錄，略過</span>'
                    : '<span class="fin-tag" style="background:rgba(21,128,61,.12);color:#15803d;">將產生</span>');
                return "<tr>" +
                  "<td>" + esc(x.unit || "—") + "</td>" +
                  "<td>" + esc(x.name || "—") + "</td>" +
                  '<td class="num">' + (x.amount ? fmtMoney(x.amount) : "—") + "</td>" +
                  "<td>" + tag + "</td>" +
                  "</tr>";
              }).join("") : '<tr><td colspan="4" class="fin-empty">此社區尚無住戶帳號</td></tr>') +
              "</tbody></table></div>";
          }
          if (okBtn) okBtn.textContent = p.todo.length ? "產生 " + p.todo.length + " 筆紀錄" : "產生紀錄";
        };

        if (monthInput) monthInput.addEventListener("change", function () { showErr(""); paint(); });
        if (modeSel) modeSel.addEventListener("change", function () {
          const mode = curMode();
          if (catInput) catInput.value = mode === "base" ? baseCat : mode;
          showErr("");
          paint();
        });
        paint();

        const cancelBtn = m.modal.querySelector("#fin_fee_batch_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };

        if (okBtn) okBtn.onclick = function () {
          if (okBtn.disabled) return;
          const mm = String((monthInput || {}).value || "").trim();
          if (!/^\d{4}-\d{2}$/.test(mm)) { showErr("請選擇有效月份"); return; }
          const date = String((m.modal.querySelector("#fin_fee_batch_date") || {}).value || "").trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showErr("請選擇認列日期"); return; }
          const category = String((catInput || {}).value || "").trim();
          if (!category) { showErr("請填寫收入科目"); return; }
          const mode = curMode();
          const bookId = String((m.modal.querySelector("#fin_fee_batch_book") || {}).value || "").trim();
          const bk = bookId ? state.books.find(function (x) { return x.id === bookId; }) : null;
          const method = bk ? String(bk.name || "") : "";
          const todo = previewOf(mm, mode).todo;
          if (!todo.length) { showErr("此月份沒有可產生的住戶（皆已存在紀錄或未設定金額）。"); return; }

          const receiptReserved = [];
          const payloads = todo.map(function (x) {
            const receiptNo = nextReceiptNo("income", date, "", receiptReserved);
            receiptReserved.push(receiptNo);
            return {
              kind: "income",
              date: date,
              category: category,
              amount: x.amount,
              target: x.label,
              method: method,
              bookId: bookId,
              months: [mm],
              receiptNo: receiptNo,
              note: mm + " " + modeLabel(mode)
            };
          });
          okBtn.disabled = true;
          const label = okBtn.textContent;
          okBtn.textContent = "產生中…";
          Model.saveTxBatch(db, cid, payloads, { uid: context.uid, name: context.name }).then(function (n) {
            m.close();
            toast("已產生 " + n + " 筆" + modeLabel(mode) + "收入");
          }).catch(function (e) {
            okBtn.disabled = false;
            okBtn.textContent = label;
            showErr("產生失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      /** 批次匯入費用設定：以 Excel／CSV 一次設定多戶（管理費或自訂費用名目；以 編號 → 戶號 → 姓名 依序比對住戶） */
      const openFeeImportModal = function (category) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const cat = String(category || "").trim();
        const isBase = !cat;
        const feeName = isBase ? "管理費" : cat;
        const amountLabel = isBase ? "每月管理費" : "每月" + cat;
        let parsed = [];

        const pick = function (obj, keys) {
          for (let i = 0; i < keys.length; i++) {
            const v = obj[keys[i]];
            if (v != null && String(v).trim() !== "") return v;
          }
          return "";
        };
        /* 月份正規化：支援 2026-1、2026/1、202601 等 → YYYY-MM（不合法或空白回傳 ""） */
        const toMonth = function (v) {
          if (v instanceof Date) {
            const y = v.getFullYear();
            const mo = v.getMonth() + 1;
            return y + "-" + (mo < 10 ? "0" + mo : "" + mo);
          }
          const s = String(v == null ? "" : v).trim();
          if (!s) return "";
          const digits = s.replace(/[^\d]/g, "");
          if (/^\d{6}$/.test(digits)) return digits.slice(0, 4) + "-" + digits.slice(4, 6);
          const mm = s.replace(/[/.]/g, "-").match(/^(\d{4})-(\d{1,2})$/);
          if (mm) {
            const mo = Number(mm[2]);
            if (mo >= 1 && mo <= 12) return mm[1] + "-" + (mo < 10 ? "0" + mo : "" + mo);
          }
          return "";
        };

        /* 住戶索引：編號／戶號／姓名 → 住戶（同鍵多筆者無法比對，回傳 null） */
        const indexOf = function (getKey) {
          const map = new Map();
          state.residents.forEach(function (r) {
            const k = getKey(r);
            if (!k) return;
            const arr = map.get(k) || [];
            arr.push(r);
            map.set(k, arr);
          });
          return map;
        };
        const byUnitNo = indexOf(function (r) { return String(r.unitNo || "").trim(); });
        const byUnit = indexOf(function (r) { return String(r.unit || "").trim().toUpperCase(); });
        const byName = indexOf(function (r) { return String(r.name || "").replace(/\s+/g, ""); });
        const uniq = function (arr) { return arr && arr.length === 1 ? arr[0] : null; };
        /* 回傳：住戶物件（唯一）、null（多筆無法比對）、undefined（查無） */
        const findByUnitNo = function (key) {
          if (!key) return undefined;
          if (byUnitNo.has(key)) return uniq(byUnitNo.get(key));
          const num = Number(key);
          if (!Number.isNaN(num)) {
            const hit = state.residents.filter(function (r) {
              const raw = String(r.unitNo || "").trim();
              const v = Number(raw);
              return raw !== "" && !Number.isNaN(v) && v === num;
            });
            if (hit.length === 1) return hit[0];
            if (hit.length > 1) return null;
          }
          return undefined;
        };

        const normalize = function (raw, i) {
          const unitNo = String(pick(raw, ["編號", "编号", "unitNo"])).trim();
          const unit = String(pick(raw, ["戶號", "户号", "unit"])).trim();
          const name = String(pick(raw, ["姓名", "住戶", "住户", "name"])).trim();
          const amountKeys = isBase
            ? ["每月管理費", "管理費", "管理费", "金額", "金额", "amount"]
            : ["每月" + cat, cat, "金額", "金额", "amount"];
          const amountText = String(pick(raw, amountKeys)).replace(/[,\s$]/g, "");
          const amount = Number(amountText);
          const startRaw = pick(raw, ["開始月份", "开始月份", "起算月份", "startMonth"]);
          const startMonth = toMonth(startRaw);
          const note = String(pick(raw, ["備註", "备注", "note"])).trim();

          const tries = [
            ["編號", findByUnitNo(unitNo)],
            ["戶號", unit ? uniq(byUnit.get(unit.toUpperCase())) : undefined],
            ["姓名", name ? uniq(byName.get(name.replace(/\s+/g, ""))) : undefined]
          ];
          let resident = null;
          let ambiguous = "";
          for (let t = 0; t < tries.length; t++) {
            const res = tries[t][1];
            if (res && typeof res === "object") { resident = res; break; }
            if (res === null && !ambiguous) ambiguous = tries[t][0];
          }

          const errs = [];
          if (!resident) errs.push(ambiguous ? ambiguous + " 對應到多筆住戶" : "找不到對應住戶（請確認編號／戶號／姓名）");
          if (!amountText || !Number.isFinite(amount) || amount < 0) errs.push(amountLabel + "無效");
          if (String(startRaw || "").trim() && !startMonth) errs.push("開始月份格式錯誤");

          return {
            no: i + 1,
            unitNo: unitNo,
            unit: resident ? String(resident.unit || "") : unit,
            name: resident ? String(resident.name || "") : name,
            amount: Number.isFinite(amount) ? amount : 0,
            startMonth: startMonth,
            note: note,
            residentId: resident ? String(resident.id || "") : "",
            errs: errs
          };
        };

        const m = openModal({
          title: isBase ? "批次匯入管理費設定" : "批次匯入「" + cat + "」設定",
          width: "min(96vw, 900px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">支援 Excel（.xlsx／.xls）與 CSV。欄位：編號、戶號、姓名（三者任一可辨識住戶，優先序：編號 → 戶號 → 姓名）、' + esc(amountLabel) + '、開始月份（選填，格式 YYYY-MM）、備註（選填）。已設定過的' + esc(feeName) + '將被覆寫。</div>' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
            '<button class="btn btn-ghost" type="button" id="fin_fee_imp_tpl">下載匯入範本</button>' +
            '<input type="file" id="fin_fee_imp_file" accept=".xlsx,.xls,.csv" style="' + inputStyle + 'flex:1 1 260px;"/>' +
            "</div>" +
            '<div id="fin_fee_imp_summary" class="fin-stat-grid"></div>' +
            '<div id="fin_fee_imp_list"></div>' +
            '<div id="fin_fee_imp_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_fee_imp_close">關閉</button>' +
            '<button class="btn btn-primary" type="button" id="fin_fee_imp_ok" disabled>開始匯入</button>'
        });
        if (!m.modal) return;

        const q = function (sel) { return m.modal.querySelector(sel); };
        const errEl = q("#fin_fee_imp_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const okBtn = q("#fin_fee_imp_ok");
        const sumEl = q("#fin_fee_imp_summary");
        const listEl = q("#fin_fee_imp_list");

        const paint = function () {
          const good = parsed.filter(function (r) { return !r.errs.length; });
          const bad = parsed.filter(function (r) { return r.errs.length; });
          if (sumEl) {
            sumEl.innerHTML = statCard("讀取筆數", String(parsed.length), "#374151") +
              statCard("可匯入", String(good.length), "#15803d") +
              statCard("有錯誤（略過）", String(bad.length), bad.length ? "#b91c1c" : "#6b7280") +
              statCard("可匯入金額合計", fmtMoney(good.reduce(function (a, r) { return a + r.amount; }, 0)), "#0f766e");
          }
          if (listEl) {
            const show = parsed.slice(0, 200);
            listEl.innerHTML = parsed.length
              ? '<div class="fin-table-wrap"><table class="fin-table"><thead><tr>' +
                "<th>列</th><th>編號</th><th>戶號</th><th>姓名</th><th>" + esc(amountLabel) + "</th><th>開始月份</th><th>備註</th><th>狀態</th>" +
                "</tr></thead><tbody>" +
                show.map(function (r) {
                  return "<tr>" +
                    "<td>" + esc(String(r.no)) + "</td>" +
                    "<td>" + esc(r.unitNo || "—") + "</td>" +
                    "<td>" + esc(r.unit || "—") + "</td>" +
                    "<td>" + esc((r.name || "—").replace(/\n/g, " ")) + "</td>" +
                    '<td class="num">' + (r.amount ? fmtMoney(r.amount) : "—") + "</td>" +
                    "<td>" + esc(r.startMonth || "—") + "</td>" +
                    "<td>" + esc(r.note || "—") + "</td>" +
                    "<td>" + (r.errs.length
                      ? '<span class="fin-tag" style="background:rgba(185,28,28,.10);color:#b91c1c;">' + esc(r.errs.join("；")) + "</span>"
                      : '<span class="fin-tag" style="background:rgba(21,128,61,.12);color:#15803d;">可匯入</span>') + "</td>" +
                    "</tr>";
                }).join("") +
                "</tbody></table></div>" +
                (parsed.length > show.length ? '<div class="fin-hint">僅顯示前 200 列，其餘將一併匯入。</div>' : "")
              : "";
          }
          if (okBtn) {
            okBtn.disabled = !good.length;
            okBtn.textContent = good.length ? "匯入 " + good.length + " 筆" : "開始匯入";
          }
        };

        const tplBtn = q("#fin_fee_imp_tpl");
        if (tplBtn) tplBtn.onclick = function () {
          const XLSX = window.XLSX;
          if (!XLSX) { showErr("Excel 元件尚未載入，請稍後再試"); return; }
          const headers = ["編號", "戶號", "姓名", amountLabel, "開始月份", "備註"];
          const r0 = state.residents[0] || null;
          const sample = [
            r0 ? String(r0.unitNo || "") : "001",
            r0 ? String(r0.unit || "") : "A-1-1",
            r0 ? String(r0.name || "").replace(/\n/g, " ") : "王大明",
            1500,
            todayStr().slice(0, 7),
            "當月" + feeName
          ];
          try {
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, sample]), feeName + "匯入範本");
            XLSX.writeFile(wb, sanitizeFilename(cName) + "_" + feeName + "批次匯入範本_" + todayStr() + ".xlsx");
          } catch (e) {
            showErr("範本產生失敗：" + (e && e.message ? e.message : "請稍後再試"));
          }
        };

        const fileInput = q("#fin_fee_imp_file");
        if (fileInput) fileInput.addEventListener("change", function () {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          const XLSX = window.XLSX;
          if (!XLSX) { showErr("Excel 元件尚未載入，請稍後再試"); return; }
          const reader = new FileReader();
          reader.onload = function () {
            try {
              const wb = XLSX.read(new Uint8Array(reader.result), { type: "array", cellDates: true });
              const sheet = wb.Sheets[wb.SheetNames[0]];
              const json = XLSX.utils.sheet_to_json(sheet, { defval: "" });
              parsed = json.map(normalize).filter(function (r) {
                return r.unitNo || r.unit || r.name || r.amount;
              });
              showErr(parsed.length ? "" : "檔案中沒有可讀取的資料列。");
              paint();
            } catch (e) {
              parsed = [];
              paint();
              showErr("檔案解析失敗：" + (e && e.message ? e.message : "請確認格式"));
            }
          };
          reader.onerror = function () { showErr("檔案讀取失敗，請再試一次。"); };
          reader.readAsArrayBuffer(file);
        });

        if (okBtn) okBtn.onclick = function () {
          if (okBtn.disabled) return;
          const good = parsed.filter(function (r) { return !r.errs.length; });
          if (!good.length) return;
          okBtn.disabled = true;
          okBtn.textContent = "匯入中…";
          const ctxArg = { uid: context.uid, name: context.name };
          let done = 0;
          const fails = [];
          const step = function (i) {
            if (i >= good.length) {
              m.close();
              toast("已匯入 " + done + " 筆" + feeName + "設定" +
                (fails.length ? "（" + fails.length + " 筆失敗，例：" + fails[0] + "）" : "") +
                (parsed.length - good.length ? "，略過 " + (parsed.length - good.length) + " 筆錯誤列" : ""),
                fails.length > 0 && done === 0);
              return;
            }
            const r = good[i];
            const p = isBase
              ? Model.saveFee(db, cid, {
                  userId: r.residentId,
                  unit: r.unit,
                  name: r.name,
                  amount: r.amount,
                  startMonth: r.startMonth,
                  note: r.note
                }, ctxArg)
              : saveFeeItem(r.residentId, cat, {
                  amount: r.amount,
                  startMonth: r.startMonth,
                  note: r.note
                });
            p.then(function () {
              done += 1;
            }).catch(function (e) {
              fails.push((r.unit || r.name || ("第 " + r.no + " 列")) + "：" + (e && e.message ? e.message : "失敗"));
            }).then(function () {
              if (okBtn) okBtn.textContent = "匯入中…（" + (i + 1) + "/" + good.length + "）";
              step(i + 1);
            });
          };
          step(0);
        };

        const closeBtn = q("#fin_fee_imp_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
        paint();
      };

      /** 定期收支項目：維護清單，並可一次產生本月的定期紀錄 */
      const openRecurringModal = function () {
        const items = cfgList("recurring").map(function (it) { return Object.assign({}, it); });
        const cats = cfgList("incomeCategories").concat(cfgList("expenseCategories"));
        const targets = incomeTargetOptions().concat(cfgList("expenseTargets"));
        const bookOpts = state.books.filter(function (bk) { return String(bk.name || "").trim(); });
        let editId = "";

        const datalist = function (id, list) {
          return '<datalist id="' + id + '">' + list.map(function (v) {
            return '<option value="' + esc(v) + '"></option>';
          }).join("") + "</datalist>";
        };
        const bookOptions = function (sel) {
          return '<option value="">未指定</option>' + bookOpts.map(function (bk) {
            return '<option value="' + esc(bk.id) + '"' + (String(sel || "") === bk.id ? " selected" : "") + ">" +
              esc(bk.name) + (bk.type ? "（" + esc(bk.type) + "）" : "") + "</option>";
          }).join("");
        };

        const m = openModal({
          title: "定期收支項目",
          width: "min(96vw, 900px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">設定每月固定發生的收支（例如清潔費、薪資、租金）；按「產生本月紀錄」會依設定的日期建立本月紀錄，已存在者自動略過。</div>' +
            '<div style="padding:12px;border-radius:14px;background:rgba(17,24,39,.03);border:1px solid rgba(17,24,39,.08);display:grid;gap:10px;">' +
            '<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;">' +
            field("類型", '<select id="fin_rec_kind" style="' + inputStyle + '"><option value="expense">支出</option><option value="income">收入</option></select>') +
            field("科目 *", '<input id="fin_rec_cat" list="fin_rec_cats" style="' + inputStyle + '"/>' + datalist("fin_rec_cats", cats)) +
            field("金額 *", '<input type="number" min="0" step="1" id="fin_rec_amount" style="' + inputStyle + '" placeholder="0"/>') +
            field("每月日期", '<input type="number" min="1" max="28" step="1" id="fin_rec_day" value="1" style="' + inputStyle + '"/>') +
            "</div>" +
            '<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;">' +
            field("對象", '<input id="fin_rec_target" list="fin_rec_targets" style="' + inputStyle + '"/>' + datalist("fin_rec_targets", targets)) +
            field("帳本", '<select id="fin_rec_book" style="' + inputStyle + '">' + bookOptions("") + "</select>") +
            field("備註", '<input id="fin_rec_note" style="' + inputStyle + '" placeholder="例如：每月清潔維護費"/>') +
            "</div>" +
            '<div style="display:flex;gap:8px;align-items:center;justify-content:flex-end;">' +
            '<button class="btn btn-ghost" type="button" id="fin_rec_cancel_edit" style="display:none;">取消編輯</button>' +
            '<button class="btn btn-primary" type="button" id="fin_rec_add">新增項目</button>' +
            "</div>" +
            "</div>" +
            '<div id="fin_rec_list"></div>' +
            '<div id="fin_rec_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_rec_close">關閉</button>' +
            '<button class="btn btn-primary" type="button" id="fin_rec_generate">產生本月紀錄</button>'
        });
        if (!m.modal) return;

        const q = function (sel) { return m.modal.querySelector(sel); };
        const errEl = q("#fin_rec_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const listEl = q("#fin_rec_list");
        const addBtn = q("#fin_rec_add");
        const cancelEditBtn = q("#fin_rec_cancel_edit");
        const bookNameOfId = function (id) {
          const bk = state.books.find(function (x) { return x.id === String(id || ""); });
          return bk ? String(bk.name || "") : "";
        };

        const renderList = function () {
          if (!listEl) return;
          if (!items.length) {
            listEl.innerHTML = '<div class="fin-table-wrap"><div class="fin-empty">尚未設定任何定期項目</div></div>';
            return;
          }
          listEl.innerHTML = '<div class="fin-table-wrap"><table class="fin-table"><thead><tr>' +
            "<th>類型</th><th>科目</th><th>對象</th><th>金額</th><th>帳本</th><th>每月日期</th><th>狀態</th>" +
            '<th style="text-align:left;">操作</th></tr></thead><tbody>' +
            items.map(function (it, idx) {
              const isExpense = it.kind !== "income";
              const tagColor = isExpense
                ? "background:rgba(185,28,28,.10);color:#b91c1c;"
                : "background:rgba(21,128,61,.12);color:#15803d;";
              const ops = (canWrite
                ? '<button class="btn btn-sm" type="button" data-rec-edit="' + idx + '">編輯</button>' +
                  '<button class="btn btn-sm" type="button" data-rec-toggle="' + idx + '">' + (it.active === false ? "啟用" : "停用") + "</button>" +
                  '<button class="btn btn-sm btn-danger" type="button" data-rec-del="' + idx + '">刪除</button>'
                : '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>');
              return "<tr>" +
                '<td><span class="fin-tag" style="' + tagColor + '">' + (isExpense ? "支出" : "收入") + "</span></td>" +
                "<td>" + esc(it.category || "—") + "</td>" +
                "<td>" + esc(it.target || "—") + "</td>" +
                '<td class="num">' + fmtMoney(it.amount) + "</td>" +
                "<td>" + esc(bookNameOfId(it.bookId) || "—") + "</td>" +
                '<td class="num">每月 ' + esc(String(it.day || 1)) + " 日</td>" +
                "<td>" + (it.active === false
                  ? '<span class="fin-tag" style="background:rgba(107,114,128,.12);color:#4b5563;">停用</span>'
                  : '<span class="fin-tag" style="background:rgba(21,128,61,.12);color:#15803d;">啟用</span>') + "</td>" +
                '<td><div class="ops">' + ops + "</div></td>" +
                "</tr>";
            }).join("") +
            "</tbody></table></div>";

          listEl.querySelectorAll("[data-rec-edit]").forEach(function (btn) {
            btn.onclick = function () {
              const it = items[Number(btn.getAttribute("data-rec-edit"))];
              if (!it) return;
              editId = it.id;
              q("#fin_rec_kind").value = it.kind === "income" ? "income" : "expense";
              q("#fin_rec_cat").value = it.category || "";
              q("#fin_rec_amount").value = it.amount ? String(it.amount) : "";
              q("#fin_rec_day").value = String(it.day || 1);
              q("#fin_rec_target").value = it.target || "";
              q("#fin_rec_book").value = it.bookId || "";
              q("#fin_rec_note").value = it.note || "";
              if (addBtn) addBtn.textContent = "更新項目";
              if (cancelEditBtn) cancelEditBtn.style.display = "";
              showErr("");
            };
          });
          listEl.querySelectorAll("[data-rec-toggle]").forEach(function (btn) {
            btn.onclick = function () {
              const it = items[Number(btn.getAttribute("data-rec-toggle"))];
              if (!it) return;
              it.active = it.active === false;
              commit(items, it.active ? "已啟用定期項目" : "已停用定期項目");
            };
          });
          listEl.querySelectorAll("[data-rec-del]").forEach(function (btn) {
            btn.onclick = function () {
              const idx = Number(btn.getAttribute("data-rec-del"));
              const it = items[idx];
              if (!it) return;
              confirmDialog({
                title: "確認刪除定期項目",
                message: "確定要刪除「" + (it.category || "未填科目") + "」的定期項目嗎？",
                okText: "確認刪除"
              }).then(function (ok) {
                if (!ok) return;
                items.splice(idx, 1);
                if (editId === it.id) resetForm();
                commit(items, "已刪除定期項目");
              });
            };
          });
        };

        const resetForm = function () {
          editId = "";
          const kind = q("#fin_rec_kind");
          if (kind) kind.value = "expense";
          ["#fin_rec_cat", "#fin_rec_amount", "#fin_rec_target", "#fin_rec_note"].forEach(function (sel) {
            const el = q(sel);
            if (el) el.value = "";
          });
          const day = q("#fin_rec_day");
          if (day) day.value = "1";
          const bk = q("#fin_rec_book");
          if (bk) bk.value = "";
          if (addBtn) addBtn.textContent = "新增項目";
          if (cancelEditBtn) cancelEditBtn.style.display = "none";
          showErr("");
        };

        const commit = function (next, okMsg) {
          if (!canWrite) { showErr("您的角色為唯讀，無法修改。"); return; }
          const cfg = currentConfig();
          cfg.recurring = next.map(function (it) { return Object.assign({}, it); });
          saveConfig(cfg, okMsg);
          renderList();
        };

        renderList();

        if (cancelEditBtn) cancelEditBtn.onclick = function () { resetForm(); };

        if (addBtn) addBtn.onclick = function () {
          const category = String((q("#fin_rec_cat") || {}).value || "").trim();
          const amount = toNum((q("#fin_rec_amount") || {}).value, 0);
          if (!category) { showErr("請填寫科目"); return; }
          if (!(amount > 0)) { showErr("請填寫大於 0 的金額"); return; }
          const payload = {
            id: editId || genId("rec"),
            kind: String((q("#fin_rec_kind") || {}).value || "expense") === "income" ? "income" : "expense",
            category: category,
            target: String((q("#fin_rec_target") || {}).value || "").trim(),
            amount: amount,
            bookId: String((q("#fin_rec_book") || {}).value || "").trim(),
            day: Math.min(28, Math.max(1, Math.round(toNum((q("#fin_rec_day") || {}).value, 1)) || 1)),
            note: String((q("#fin_rec_note") || {}).value || "").trim(),
            active: true
          };
          const idx = items.findIndex(function (it) { return it.id === editId; });
          if (idx >= 0) items[idx] = payload;
          else items.push(payload);
          const wasEdit = idx >= 0;
          commit(items, wasEdit ? "已更新定期項目" : "已新增定期項目");
          resetForm();
        };

        const closeBtn = q("#fin_rec_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };

        const genBtn = q("#fin_rec_generate");
        if (genBtn) genBtn.onclick = function () {
          if (genBtn.disabled) return;
          if (!canWrite) { showErr("您的角色為唯讀，無法產生紀錄。"); return; }
          const mm = todayStr().slice(0, 7);
          const y = Number(mm.slice(0, 4));
          const mo = Number(mm.slice(5, 7));
          const lastDay = new Date(y, mo, 0).getDate();
          const active = items.filter(function (it) {
            return it.active !== false && it.category && toNum(it.amount, 0) > 0;
          });
          if (!active.length) { showErr("尚未設定任何啟用中的定期項目（需有科目與金額）。"); return; }
          const todo = active.filter(function (it) {
            const kind = it.kind === "income" ? "income" : "expense";
            return !state.tx.some(function (t) {
              const tk = t.kind === "expense" ? "expense" : "income";
              return tk === kind &&
                String(t.category || "") === it.category &&
                String(t.target || "") === String(it.target || "") &&
                toNum(t.amount, 0) === toNum(it.amount, 0) &&
                coversMonth(t, mm);
            });
          });
          if (!todo.length) { showErr(mm + " 的定期紀錄皆已存在，無需重複產生。"); return; }
          const recReserved = { income: [], expense: [] };
          const payloads = todo.map(function (it) {
            const day = Math.min(Math.max(1, Math.round(toNum(it.day, 1)) || 1), lastDay);
            const bk = it.bookId ? state.books.find(function (x) { return x.id === it.bookId; }) : null;
            const txKind = it.kind === "income" ? "income" : "expense";
            const txDate = ymd(new Date(y, mo - 1, day));
            const receiptNo = nextReceiptNo(txKind, txDate, "", recReserved[txKind]);
            recReserved[txKind].push(receiptNo);
            return {
              kind: txKind,
              date: txDate,
              category: it.category,
              amount: toNum(it.amount, 0),
              target: it.target || "",
              method: bk ? String(bk.name || "") : "",
              bookId: bk ? String(bk.id) : "",
              months: [],
              receiptNo: receiptNo,
              note: it.note || "定期項目"
            };
          });
          genBtn.disabled = true;
          const label = genBtn.textContent;
          genBtn.textContent = "產生中…";
          Model.saveTxBatch(db, cid, payloads, { uid: context.uid, name: context.name }).then(function (n) {
            genBtn.disabled = false;
            genBtn.textContent = label;
            showErr("");
            toast("已產生 " + n + " 筆定期紀錄（" + mm + "）");
          }).catch(function (e) {
            genBtn.disabled = false;
            genBtn.textContent = label;
            showErr("產生失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      /** 管理費催收通知函：預覽、分享（LINE／Email／簡訊／複製）、下載與發送紀錄 */
      const openFeeNoticeModal = function (userId) {
        const r = state.residents.find(function (x) { return x.id === userId; });
        if (!r) { toast("找不到該住戶", true); return; }
        const months = (feeArrears()[userId] || []);
        if (!months.length) { toast("此住戶目前無欠繳紀錄", true); return; }
        const N = window.NwFeeNotice;
        if (!N || typeof N.buildNoticeHtml !== "function") { toast("通知函模組尚未載入", true); return; }
        N.ensureStyles();

        const cfg = noticeCfg();
        const payload = buildNoticePayload(r, months);
        const noticeText = function () { return N.buildNoticeText(payload); };
        const sent = [];
        let publishedId = "";

        const m = openModal({
          title: "管理費催收通知函",
          width: "min(96vw, 880px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">繳納期限依「設定」分頁的期限天數（目前 ' + esc(String(cfg.dueDays)) + " 天）計算，至 " +
            esc(N.rocDate(payload.deadline)) + "；已發送的管道會寫回通知紀錄。</div>" +
            '<div class="fn-preview">' + N.buildNoticeHtml(payload) + "</div>" +
            '<div style="display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));">' +
            field("Email 收件者", '<input type="email" id="fin_notice_email" value="' + esc(r.email || "") +
              '" placeholder="住戶 Email" style="' + inputStyle + '"/>') +
            field("簡訊收件號碼", '<input type="tel" id="fin_notice_phone" value="' + esc(r.phone || "") +
              '" placeholder="住戶手機號碼" style="' + inputStyle + '"/>') +
            "</div>" +
            '<div class="fin-hint" id="fin_notice_sent"></div>' +
            '<div id="fin_notice_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_notice_close">關閉</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_notice_img">下載圖片</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_notice_pdf">下載 PDF</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_notice_print">列印</button>' +
            '<button class="btn btn-line" type="button" id="fin_notice_line">轉發 LINE</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_notice_copy">複製文字</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_notice_mail">Email</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_notice_sms">簡訊</button>'
        });
        if (!m.modal) return;

        const errEl = m.modal.querySelector("#fin_notice_err");
        const sentEl = m.modal.querySelector("#fin_notice_sent");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const markSent = function (key) {
          if (sent.indexOf(key) === -1) sent.push(key);
          if (sentEl) {
            sentEl.textContent = sent.length
              ? "已發送管道：" + sent.map(function (k) { return NOTICE_CHANNELS[k] || k; }).join("、")
              : "";
          }
        };
        const closeBtn = m.modal.querySelector("#fin_notice_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };

        /* 建立通知紀錄並回寫發送管道（唯讀角色不寫入，仍可下載檔案） */
        const ensureNotice = function () {
          if (!canWrite) return Promise.resolve("");
          if (publishedId) return Promise.resolve(publishedId);
          return Model.saveNotice(db, cid, payload, { uid: context.uid, name: context.name }).then(function (id) {
            publishedId = id;
            return id;
          });
        };
        const recordChannel = function (key) {
          markSent(key);
          if (!canWrite) { showErr("您的角色為唯讀，發送紀錄不會寫回資料庫。"); return Promise.resolve(""); }
          return ensureNotice().then(function (id) {
            return Model.updateNoticeChannels(db, cid, id, sent).then(function () { return id; });
          }, function () { return publishedId; });
        };

        const runBusy = function (btn, busyLabel, task) {
          if (!btn || btn.disabled) return;
          const label = btn.textContent;
          btn.disabled = true;
          btn.textContent = busyLabel;
          const done = function () { btn.disabled = false; btn.textContent = label; };
          Promise.resolve().then(task).then(done, function (e) {
            done();
            showErr("操作失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };

        const imgBtn = m.modal.querySelector("#fin_notice_img");
        if (imgBtn) imgBtn.onclick = function () {
          runBusy(imgBtn, "產生中…", function () {
            return N.downloadImage(payload, N.noticeFilename(payload, "png")).then(function () {
              return recordChannel("image");
            });
          });
        };
        const pdfBtn = m.modal.querySelector("#fin_notice_pdf");
        if (pdfBtn) pdfBtn.onclick = function () {
          runBusy(pdfBtn, "產生中…", function () {
            return N.downloadPdf(payload, N.noticeFilename(payload, "pdf")).then(function () {
              return recordChannel("pdf");
            });
          });
        };
        const printBtn = m.modal.querySelector("#fin_notice_print");
        if (printBtn) printBtn.onclick = function () {
          if (typeof N.print !== "function") { showErr("此瀏覽器不支援列印。"); return; }
          runBusy(printBtn, "準備中…", function () {
            return N.print(payload).then(function (ok) {
              if (!ok) { showErr("列印視窗開啟失敗，請改用「下載 PDF」。"); return; }
              return recordChannel("print");
            });
          });
        };
        const copyBtn = m.modal.querySelector("#fin_notice_copy");
        if (copyBtn) copyBtn.onclick = function () {
          Promise.resolve(N.copyText ? N.copyText(noticeText()) : false).then(function (ok) {
            if (!ok) { showErr("複製失敗，請改用「下載圖片」自行選取內容。"); return; }
            showErr("");
            toast("已複製通知文字");
            recordChannel("copy");
          });
        };
        const mailBtn = m.modal.querySelector("#fin_notice_mail");
        if (mailBtn) mailBtn.onclick = function () {
          const el = m.modal.querySelector("#fin_notice_email");
          const to = String((el && el.value) || "").trim();
          if (!to) { showErr("請先填寫 Email 收件者。"); return; }
          showErr("");
          N.shareEmail(to, String(cfg.docTitle || "管理費催收通知函"), noticeText());
          toast("已開啟郵件軟體");
          recordChannel("email");
        };
        const smsBtn = m.modal.querySelector("#fin_notice_sms");
        if (smsBtn) smsBtn.onclick = function () {
          const el = m.modal.querySelector("#fin_notice_phone");
          const num = String((el && el.value) || "").trim();
          if (!num) { showErr("請先填寫簡訊收件號碼。"); return; }
          showErr("");
          N.shareSms(num, noticeText());
          toast("已開啟簡訊軟體");
          recordChannel("sms");
        };
        const lineBtn = m.modal.querySelector("#fin_notice_line");
        if (lineBtn) lineBtn.onclick = function () {
          if (lineBtn.disabled) return;
          if (!canWrite) { showErr("您沒有建立公開連結的權限，無法轉發。"); return; }
          const msg = payload.communityName + " 管理費催收通知";
          if (publishedId) {
            N.shareLine(N.publicUrl(cid, publishedId), msg);
            recordChannel("line");
            return;
          }
          /* 先開好視窗再寫入資料，避免瀏覽器阻擋彈出視窗 */
          const win = window.open("", "_blank");
          const label = lineBtn.textContent;
          lineBtn.disabled = true;
          lineBtn.textContent = "產生連結…";
          const restore = function () { lineBtn.disabled = false; lineBtn.textContent = label; };
          ensureNotice().then(function (id) {
            return recordChannel("line").then(function () { return id; });
          }).then(function (id) {
            restore();
            const link = N.publicUrl(cid, id);
            const share = "https://line.me/R/msg/text/?" + encodeURIComponent(msg + "\n" + link);
            if (win && !win.closed) {
              try { win.location.href = share; return; } catch (e) { /* 改用另開視窗 */ }
            }
            N.shareLine(link, msg);
          }, function (e) {
            restore();
            if (win && !win.closed) { try { win.close(); } catch (err) { /* 忽略 */ } }
            showErr("建立公開連結失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      /** 批次催收通知：勾選多戶，一次建立通知紀錄並批次下載 PDF */
      const openNoticeBatchModal = function () {
        const N = window.NwFeeNotice;
        if (!N || typeof N.buildNoticeHtml !== "function") { toast("通知函模組尚未載入", true); return; }
        N.ensureStyles();
        const arrears = feeArrears();
        const rows = state.residents.filter(function (r) {
          return (arrears[r.id] || []).length;
        }).map(function (r) {
          const list = arrears[r.id] || [];
          return {
            id: r.id,
            unit: String(r.unit || ""),
            name: String(r.name || ""),
            count: list.length,
            owe: list.reduce(function (a, x) { return a + toNum(x.owe, 0); }, 0)
          };
        });
        if (!rows.length) { toast("目前沒有欠繳管理費的住戶", true); return; }
        const cfg = noticeCfg();

        const m = openModal({
          title: "批次催收通知",
          width: "min(96vw, 760px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">勾選要催收的住戶，可一次建立通知紀錄（含免登入公開連結）並批次下載 PDF。繳納期限為發文日 +' +
            esc(String(cfg.dueDays)) + " 天（可於「設定」分頁調整）。</div>" +
            '<div class="fin-toolbar" style="justify-content:flex-start;gap:8px;">' +
            '<button class="btn btn-sm btn-ghost" type="button" id="fin_nb_all">全選</button>' +
            '<button class="btn btn-sm btn-ghost" type="button" id="fin_nb_none">取消全選</button>' +
            '<span class="fin-hint" id="fin_nb_cnt"></span>' +
            "</div>" +
            '<div class="fin-table-wrap" style="max-height:46vh;overflow:auto;"><table class="fin-table"><thead><tr>' +
            '<th style="width:52px;text-align:center;">選取</th><th>戶號</th><th>姓名</th><th>欠繳期數</th><th>尚欠合計</th>' +
            "</tr></thead><tbody>" +
            rows.map(function (x) {
              return "<tr>" +
                '<td style="text-align:center;"><input type="checkbox" data-fin-nb-row="' + esc(x.id) + '" checked/></td>' +
                "<td>" + esc(x.unit || "—") + "</td>" +
                "<td>" + esc(x.name || "—") + "</td>" +
                '<td class="num">' + esc(String(x.count)) + "</td>" +
                '<td class="num" style="font-weight:900;">' + fmtMoney(x.owe) + "</td>" +
                "</tr>";
            }).join("") +
            "</tbody></table></div>" +
            '<div id="fin_nb_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_nb_close">關閉</button>' +
            (canWrite
              ? '<button class="btn btn-ghost" type="button" id="fin_nb_save">建立通知紀錄</button>' +
                '<button class="btn btn-primary" type="button" id="fin_nb_pdf">批次下載 PDF</button>'
              : "")
        });
        if (!m.modal) return;

        const q = function (sel) { return m.modal.querySelector(sel); };
        const errEl = q("#fin_nb_err");
        const cntEl = q("#fin_nb_cnt");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const boxes = function () {
          return Array.prototype.slice.call(m.modal.querySelectorAll("[data-fin-nb-row]"));
        };
        const checkedIds = function () {
          return boxes().filter(function (b) { return b.checked; })
            .map(function (b) { return b.getAttribute("data-fin-nb-row"); });
        };
        const refresh = function () {
          if (cntEl) cntEl.textContent = "已勾選 " + checkedIds().length + " / " + rows.length + " 戶";
        };
        boxes().forEach(function (b) {
          b.addEventListener("change", function () { showErr(""); refresh(); });
        });
        const allBtn = q("#fin_nb_all");
        if (allBtn) allBtn.onclick = function () {
          boxes().forEach(function (b) { b.checked = true; });
          showErr("");
          refresh();
        };
        const noneBtn = q("#fin_nb_none");
        if (noneBtn) noneBtn.onclick = function () {
          boxes().forEach(function (b) { b.checked = false; });
          showErr("");
          refresh();
        };
        const closeBtn = q("#fin_nb_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
        refresh();
        if (!canWrite) return;

        const runBusy = function (btn, busyLabel, task) {
          if (!btn || btn.disabled) return;
          const label = btn.textContent;
          btn.disabled = true;
          btn.textContent = busyLabel;
          const done = function () { btn.disabled = false; btn.textContent = label; };
          Promise.resolve().then(task).then(done, function (e) {
            done();
            showErr("操作失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
        const payloadOf = function (id) {
          const r = state.residents.find(function (x) { return x.id === id; }) || { id: id };
          return buildNoticePayload(r, arrears[id] || []);
        };

        const saveBtn = q("#fin_nb_save");
        if (saveBtn) saveBtn.onclick = function () {
          const ids = checkedIds();
          if (!ids.length) { showErr("請至少勾選一戶。"); return; }
          runBusy(saveBtn, "產生中…", function () {
            let n = 0;
            return ids.reduce(function (p, id) {
              return p.then(function () {
                saveBtn.textContent = "產生中 " + (n + 1) + "/" + ids.length + "…";
                return Model.saveNotice(db, cid, payloadOf(id), { uid: context.uid, name: context.name })
                  .then(function () { n += 1; });
              });
            }, Promise.resolve()).then(function () {
              toast("已建立 " + ids.length + " 筆通知紀錄");
              m.close();
            });
          });
        };

        const pdfBtn = q("#fin_nb_pdf");
        if (pdfBtn) pdfBtn.onclick = function () {
          const ids = checkedIds();
          if (!ids.length) { showErr("請至少勾選一戶。"); return; }
          runBusy(pdfBtn, "準備中…", function () {
            let n = 0;
            return ids.reduce(function (p, id) {
              return p.then(function () {
                const payload = payloadOf(id);
                pdfBtn.textContent = "下載 PDF " + (n + 1) + "/" + ids.length + "…";
                return Model.saveNotice(db, cid, payload, { uid: context.uid, name: context.name })
                  .then(function (nid) {
                    return Model.updateNoticeChannels(db, cid, nid, ["pdf"]).catch(function () { return null; })
                      .then(function () { return N.downloadPdf(payload, N.noticeFilename(payload, "pdf")); });
                  })
                  .then(function () { n += 1; });
              });
            }, Promise.resolve()).then(function () {
              toast("已產生 " + ids.length + " 份 PDF");
            });
          });
        };
      };

      /** 催收通知函內容預覽（設定頁，套用目前欄位值） */
      const openNoticePreview = function (override) {
        const N = window.NwFeeNotice;
        if (!N || typeof N.buildNoticeHtml !== "function") { toast("通知函模組尚未載入", true); return; }
        N.ensureStyles();
        const cur = todayStr().slice(0, 7);
        const sample = [
          { month: shiftMonth(cur, -2), amount: 1500, paid: 0, owe: 1500 },
          { month: shiftMonth(cur, -1), amount: 1500, paid: 500, owe: 1000 }
        ];
        const payload = buildNoticePayload({ id: "", unit: "A-12", name: "王小明" }, sample, override);
        const m = openModal({
          title: "催收通知函預覽（範例）",
          width: "min(96vw, 880px)",
          bodyHtml: '<div class="fin-preview">' + N.buildNoticeHtml(payload) + "</div>",
          footerHtml: '<button class="btn btn-ghost" type="button" id="fin_np_close">關閉</button>'
        });
        const b = m.modal && m.modal.querySelector("#fin_np_close");
        if (b) b.onclick = function () { m.close(); };
      };

      /* ---------------- 報表面板 ---------------- */

      const renderReportPanel = function () {
        const r = state.report;
        /* 報表已發生日期不得早於「財報系統功能啟用日期」 */
        const minDate = enableDate();
        if (minDate) {
          if (r.from && r.from < minDate) r.from = minDate;
          if (r.to && r.to < minDate) r.to = minDate;
          if (r.from && r.to && r.from > r.to) r.to = r.from;
        }
        const agg = Model.aggregate(state.tx, state.bank, { from: r.from, to: r.to }, state.books);
        const presets = [
          { id: "day", label: "本日" },
          { id: "month", label: "本月" },
          { id: "year", label: "本年" },
          { id: "custom", label: "自訂" }
        ];
        const catTableRow = function (row, kindLabel, color) {
          return "<tr><td>" + esc(kindLabel) + "</td><td>" + esc(row.category) + "</td>" +
            '<td class="num" style="color:' + color + ';">' + fmtMoney(row.amount) + "</td>" +
            '<td class="num">' + row.pct.toFixed(2) + "%</td></tr>";
        };
        const catRows = agg.incomeByCat.map(function (x) { return catTableRow(x, "收入", "#15803d"); })
          .concat(agg.expenseByCat.map(function (x) { return catTableRow(x, "支出", "#b91c1c"); }));
        const monthRows = agg.monthly.map(function (m) {
          return "<tr><td>" + esc(m.month) + '</td><td class="num" style="color:#15803d;">' + fmtMoney(m.income) + "</td>" +
            '<td class="num" style="color:#b91c1c;">' + fmtMoney(m.expense) + "</td>" +
            '<td class="num">' + fmtMoney(m.net) + "</td></tr>";
        });
        /* 期間內的管理費應收／實收（僅「本月」「本年」報表列入） */
        const fees = reportFees();
        const feeDue = fees ? fees.due : 0;
        const feeReceived = fees ? fees.received : 0;
        const feeRate = fees ? fees.rate : 0;
        const pickerLabels = { day: "選擇日期", month: "選擇月份", year: "選擇年份" };
        const pickerOpts = pickerLabels[r.preset] ? periodOptions(r.preset, minDate) : [];
        let pickerValue = r.preset === "month" ? String(r.from).slice(0, 7)
          : r.preset === "year" ? String(r.from).slice(0, 4)
            : String(r.from);
        if (pickerOpts.length && pickerOpts.indexOf(pickerValue) === -1) pickerValue = pickerOpts[0];
        const pickerHtml = pickerLabels[r.preset]
          ? '<div class="field"><label>' + pickerLabels[r.preset] + "</label>" +
            '<select data-fin-picker="' + r.preset + '" style="' + inputStyle + 'width:auto;">' +
            pickerOpts.map(function (v) {
              return '<option value="' + esc(v) + '"' + (v === pickerValue ? " selected" : "") + ">" + esc(v) + "</option>";
            }).join("") +
            "</select></div>"
          : "";
        const maxDate = yesterdayStr();
        /* 起日／迄日僅於「自訂」時顯示 */
        const rangeFields = r.preset === "custom"
          ? '<div class="field"><label>起日</label><input type="date" data-fin-range="from" max="' + maxDate + '"' +
            (minDate ? ' min="' + minDate + '"' : "") + ' value="' + esc(r.from) + '"/></div>' +
            '<div class="field"><label>迄日</label><input type="date" data-fin-range="to" max="' + maxDate + '"' +
            (minDate ? ' min="' + minDate + '"' : "") + ' value="' + esc(r.to) + '"/></div>'
          : "";
        /* 報表備註／建議：自動依本期收支產生，使用者可手動修改 */
        const noteLabels = {
          day: "備註事項（列為報表第六項）",
          month: "重要事項與建議（列為報表第五項）",
          year: "年度重點與建議（列為報表第四項）"
        };
        const noteField = (function () {
          if (!noteLabels[r.preset]) return "";
          const stored = String(((state.report.notes || {})[r.preset]) || "").trim();
          const autoText = Export.autoNote(r.preset, agg, fees);
          const display = stored || autoText;
          return '<div class="field" style="margin-top:10px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">' +
            "<label style=\"margin:0;\">" + noteLabels[r.preset] +
            '<span style="color:#9ca3af;font-weight:700;">　（自動產生，可手動修改）</span></label>' +
            '<button class="btn btn-ghost btn-sm" type="button" data-fin-note-regen="1" style="margin:0;">重新產生</button>' +
            '</div>' +
            '<textarea rows="3" data-fin-report-note="1" placeholder="可手動輸入內容，將列印於報表"' +
            ' style="' + inputStyle + 'resize:vertical;line-height:1.6;">' +
            esc(display) + "</textarea></div>";
        })();
        return "" +
          '<div class="fin-toolbar">' +
          presets.map(function (p) {
            return '<button class="btn btn-sm ' + (r.preset === p.id ? "btn-primary" : "btn-ghost") +
              '" type="button" data-fin-preset="' + esc(p.id) + '">' + esc(p.label) + "</button>";
          }).join("") +
          pickerHtml +
          rangeFields +
          (canWrite ? '<button class="btn" type="button" data-fin-import="1">批次匯入</button>' : "") +
          '<button class="btn" type="button" data-fin-export="report">匯出 Excel</button>' +
          '<button class="btn" type="button" data-fin-pdf="1">匯出 PDF</button>' +
          '<button class="btn" type="button" data-fin-budget="1">年度預算</button>' +
          '<button class="btn" type="button" data-fin-backup="1">資料備份</button>' +
          '<button class="btn btn-ghost" type="button" data-fin-audit="1">稽核紀錄</button>' +
          "</div>" +
          noteField +
          '<div class="fin-stat-grid">' +
          statCard("收入合計", fmtMoney(agg.totalIncome), "#15803d") +
          (fees ? statCard("應收收入（管理費收入）", fmtMoney(feeDue), "#0f766e") : "") +
          statCard("支出合計", fmtMoney(agg.totalExpense), "#b91c1c") +
          (fees ? statCard("應付支出", fmtMoney(agg.totalExpense), "#b45309") : "") +
          (r.preset === "month"
            ? statCard("管理費達成率", feeDue > 0 ? feeRate.toFixed(1) + "%" : "—", feeRate >= 100 ? "#15803d" : (feeRate >= 80 ? "#b45309" : "#b91c1c"))
            : "") +
          statCard("淨額", fmtMoney(agg.net), agg.net >= 0 ? "#15803d" : "#b91c1c") +
          statCard("銀行期末餘額", fmtMoney(agg.bankBalance), "#1d4ed8") +
          "</div>" +
          (fees
            ? '<div class="fin-hint">「應收收入（管理費收入）」＝期間內各住戶「管理費」子分頁設定的應收總額；「應付支出」＝期間支出明細合計' +
              (r.preset === "month" ? "；「管理費達成率」＝管理費實收 " + fmtMoney(feeReceived) + " ÷ 應收 " + fmtMoney(feeDue) : "") + "。</div>"
            : "") +
          "<h3 style=\"margin:6px 0 0;font-size:calc(14px * var(--fs, 1));\">分類統計</h3>" +
          '<div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>類型</th><th>類別</th><th>金額</th><th>佔比</th></tr></thead>' +
          "<tbody>" + (catRows.length ? catRows.join("") : '<tr><td colspan="4" class="fin-empty">無資料</td></tr>') + "</tbody></table></div>" +
          "<h3 style=\"margin:6px 0 0;font-size:calc(14px * var(--fs, 1));\">月報表</h3>" +
          '<div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>月份</th><th>收入</th><th>支出</th><th>淨額</th></tr></thead>' +
          "<tbody>" + (monthRows.length ? monthRows.join("") : '<tr><td colspan="4" class="fin-empty">無資料</td></tr>') + "</tbody></table></div>";
      };

      const statCard = function (k, v, color) {
        return '<div class="fin-stat"><div class="k">' + esc(k) + '</div><div class="v" style="color:' +
          esc(color || "#111827") + ';">' + esc(v) + "</div></div>";
      };

      /* ---------------- 年度預算 ---------------- */

      /** 目前檢視的預算年度（預設明年度，可切換回看歷年） */
      const budgetYear = function () {
        return String(state.budgetYear || (new Date().getFullYear() + 1));
      };

      /** 可選的預算年度清單（今年前 4 年至後 3 年） */
      const budgetYearOptions = function () {
        const base = new Date().getFullYear();
        const list = [];
        for (let y = base - 4; y <= base + 3; y += 1) list.push(String(y));
        return list;
      };

      /** 該年度的預算科目列（科目取自設定子分頁的分類，金額預設 0） */
      const budgetRows = function (year) {
        const saved = state.budgets[String(year || "")] || [];
        const find = function (kind, cat) {
          const hit = saved.find(function (x) { return x.kind === kind && x.category === cat; });
          return hit ? toNum(hit.amount, 0) : 0;
        };
        const income = cfgList("incomeCategories").map(function (c) {
          return { kind: "income", category: c, amount: find("income", c) };
        });
        const expense = cfgList("expenseCategories").map(function (c) {
          return { kind: "expense", category: c, amount: find("expense", c) };
        });
        return income.concat(expense);
      };

      /** 依「上一年度」（預算年度的前一年）實際收支，產生各科目的建議預算 */
      const suggestBudgetRows = function (year) {
        const refYear = String(Number(year) - 1);
        const sumByCat = function (kind) {
          const map = {};
          state.tx.forEach(function (t) {
            const isExpense = t.kind === "expense";
            if (kind === "expense" ? !isExpense : isExpense) return;
            if (String(t.date || "").slice(0, 4) !== refYear) return;
            const c = String(t.category || "").trim();
            if (!c) return;
            map[c] = (map[c] || 0) + toNum(t.amount, 0);
          });
          return map;
        };
        const incomeMap = sumByCat("income");
        const expenseMap = sumByCat("expense");
        const income = cfgList("incomeCategories").map(function (c) {
          return { kind: "income", category: c, amount: toNum(incomeMap[c], 0) };
        });
        const expense = cfgList("expenseCategories").map(function (c) {
          return { kind: "expense", category: c, amount: toNum(expenseMap[c], 0) };
        });
        const rows = income.concat(expense);
        const hasAny = rows.some(function (r) { return r.amount > 0; });
        return { year: refYear, rows: rows, hasAny: hasAny };
      };

      /** 預算合計卡片 */
      const budgetTotalsHtml = function (list) {
        const sum = function (kind) {
          return (Array.isArray(list) ? list : []).reduce(function (a, r) {
            const hit = kind === "expense" ? r.kind === "expense" : r.kind !== "expense";
            return hit ? a + toNum(r.amount, 0) : a;
          }, 0);
        };
        const inc = sum("income");
        const exp = sum("expense");
        return statCard("收入預算合計", fmtMoney(inc), "#15803d") +
          statCard("支出預算合計", fmtMoney(exp), "#b91c1c") +
          statCard("收支結餘", fmtMoney(inc - exp), inc - exp >= 0 ? "#15803d" : "#b91c1c");
      };

      /** 指定年度各科目的實際收支（依已登錄明細彙整） */
      const actualByCat = function (year) {
        const y = String(year || "");
        const income = {};
        const expense = {};
        state.tx.forEach(function (t) {
          if (String(t.date || "").slice(0, 4) !== y) return;
          const c = String(t.category || "").trim();
          if (!c) return;
          const map = t.kind === "expense" ? expense : income;
          map[c] = (map[c] || 0) + toNum(t.amount, 0);
        });
        return { income: income, expense: expense };
      };

      /** 預算 vs 實際對照表（含差異與執行率） */
      const budgetCompareHtml = function (year, list) {
        const act = actualByCat(year);
        const rows = (Array.isArray(list) ? list : []).map(function (r) {
          const isExpense = r.kind === "expense";
          const map = isExpense ? act.expense : act.income;
          const budget = toNum(r.amount, 0);
          const real = toNum(map[r.category], 0);
          return { kind: r.kind, category: r.category, budget: budget, real: real };
        });
        if (!rows.length) return '<div class="fin-empty">尚未設定任何科目</div>';
        const sumOf = function (kind, key) {
          return rows.reduce(function (a, r) {
            const hit = kind === "expense" ? r.kind === "expense" : r.kind !== "expense";
            return hit ? a + toNum(r[key], 0) : a;
          }, 0);
        };
        const line = function (r) {
          const isExpense = r.kind === "expense";
          const tagColor = isExpense
            ? "background:rgba(185,28,28,.10);color:#b91c1c;"
            : "background:rgba(21,128,61,.12);color:#15803d;";
          const diff = r.budget - r.real;
          const rate = r.budget > 0 ? Math.round((r.real / r.budget) * 1000) / 10 : null;
          const diffColor = diff < 0 ? "#b91c1c" : (diff > 0 ? "#15803d" : "#6b7280");
          return "<tr>" +
            '<td><span class="fin-tag" style="' + tagColor + '">' + (isExpense ? "支出" : "收入") + "</span></td>" +
            "<td>" + esc(r.category) + "</td>" +
            '<td class="num">' + esc(fmtMoney(r.budget)) + "</td>" +
            '<td class="num">' + esc(fmtMoney(r.real)) + "</td>" +
            '<td class="num" style="color:' + diffColor + ';font-weight:800;">' + esc(fmtMoney(diff)) + "</td>" +
            '<td class="num">' + (rate === null ? "—" : esc(rate + "%")) + "</td>" +
            "</tr>";
        };
        const totalRow = function (label, kind) {
          const b = sumOf(kind, "budget");
          const a = sumOf(kind, "real");
          const diff = b - a;
          const rate = b > 0 ? Math.round((a / b) * 1000) / 10 : null;
          const diffColor = diff < 0 ? "#b91c1c" : (diff > 0 ? "#15803d" : "#6b7280");
          return '<tr style="background:rgba(17,24,39,.04);font-weight:800;">' +
            '<td colspan="2">' + esc(label) + "</td>" +
            '<td class="num">' + esc(fmtMoney(b)) + "</td>" +
            '<td class="num">' + esc(fmtMoney(a)) + "</td>" +
            '<td class="num" style="color:' + diffColor + ';">' + esc(fmtMoney(diff)) + "</td>" +
            '<td class="num">' + (rate === null ? "—" : esc(rate + "%")) + "</td>" +
            "</tr>";
        };
        return '<table class="fin-table"><thead><tr>' +
          "<th>類型</th><th>科目</th><th>預算金額</th><th>實際金額</th><th>差異</th><th>執行率</th>" +
          "</tr></thead><tbody>" +
          rows.map(line).join("") +
          totalRow("收入合計", "income") +
          totalRow("支出合計", "expense") +
          "</tbody></table>";
      };

      /** 年度財務預算表：編輯、儲存、列印與匯出 */
      const openBudgetModal = function () {
        const year = budgetYear();
        const refYear = String(Number(year) - 1);
        const rows = budgetRows(year);
        const rowHtml = function (row) {
          const isExpense = row.kind === "expense";
          const tagColor = isExpense
            ? "background:rgba(185,28,28,.10);color:#b91c1c;"
            : "background:rgba(21,128,61,.12);color:#15803d;";
          return "<tr>" +
            '<td><span class="fin-tag" style="' + tagColor + '">' + (isExpense ? "支出" : "收入") + "</span></td>" +
            "<td>" + esc(row.category) + "</td>" +
            '<td class="num"><input type="number" inputmode="decimal" min="0" step="1" ' +
            'data-budget-amount data-kind="' + esc(row.kind) + '" data-cat="' + esc(row.category) + '" ' +
            'value="' + (row.amount ? esc(String(row.amount)) : "") + '" placeholder="0" ' +
            'style="width:100%;min-width:110px;padding:8px 10px;border-radius:10px;border:1px solid rgba(17,24,39,.12);font-weight:800;text-align:right;"/></td>' +
            "</tr>";
        };
        const m = openModal({
          title: year + " 年度財務預算表",
          width: "min(96vw, 920px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
            '<label for="fin_budget_year" style="font-weight:800;font-size:calc(13px * var(--fs, 1));color:#374151;">預算年度</label>' +
            '<select id="fin_budget_year" style="padding:8px 12px;border-radius:10px;border:1px solid rgba(17,24,39,.14);font-weight:800;background:#fff;">' +
            budgetYearOptions().map(function (y) {
              return '<option value="' + y + '"' + (y === year ? " selected" : "") + ">" + y + " 年</option>";
            }).join("") +
            "</select>" +
            '<span class="fin-hint" style="flex:1 1 auto;">切換年度會重新載入該年度預算（未儲存的變更將不保留）。</span>' +
            "</div>" +
            '<div class="fin-hint">' + esc(year) + ' 年度的財務預算表，科目依「設定」子分頁的分類帶入；金額請自行輸入，未填寫視為 0。按「建議」會依上一年度（' + esc(refYear) + '）實際收支自動帶入建議金額。</div>' +
            '<div id="fin_budget_totals" class="fin-stat-grid">' + budgetTotalsHtml(rows) + "</div>" +
            '<div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>類型</th><th>科目</th><th>預算金額</th></tr></thead>' +
            "<tbody>" + (rows.length ? rows.map(rowHtml).join("") : '<tr><td colspan="3" class="fin-empty">尚未設定任何科目</td></tr>') + "</tbody></table></div>" +
            '<div style="font-weight:800;font-size:calc(13px * var(--fs, 1));color:#374151;margin-top:2px;">預算 vs 實際（' + esc(year) + " 年度，實際值取自已登錄明細）</div>" +
            '<div class="fin-table-wrap" id="fin_budget_cmp">' + budgetCompareHtml(year, rows) + "</div>" +
            '<div id="fin_budget_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_budget_close">關閉</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_budget_excel">匯出 Excel</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_budget_pdf">下載 PDF</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_budget_print">列印</button>' +
            '<button class="btn btn-ghost" type="button" id="fin_budget_suggest">建議</button>' +
            '<button class="btn btn-primary" type="button" id="fin_budget_save"' + (canWrite ? "" : " disabled") + ">儲存</button>"
        });
        if (!m.modal) return;

        const errEl = m.modal.querySelector("#fin_budget_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const collect = function () {
          return Array.prototype.map.call(m.modal.querySelectorAll("[data-budget-amount]"), function (el) {
            return {
              kind: el.getAttribute("data-kind") === "expense" ? "expense" : "income",
              category: el.getAttribute("data-cat"),
              amount: toNum(el.value, 0)
            };
          });
        };
        const totalsEl = m.modal.querySelector("#fin_budget_totals");
        const cmpEl = m.modal.querySelector("#fin_budget_cmp");
        m.modal.querySelectorAll("[data-budget-amount]").forEach(function (el) {
          el.addEventListener("input", function () {
            if (totalsEl) totalsEl.innerHTML = budgetTotalsHtml(collect());
            if (cmpEl) cmpEl.innerHTML = budgetCompareHtml(year, collect());
          });
        });

        const yearSel = m.modal.querySelector("#fin_budget_year");
        if (yearSel) yearSel.onchange = function () {
          state.budgetYear = String(yearSel.value || year);
          m.close();
          openBudgetModal();
        };

        const closeBtn = m.modal.querySelector("#fin_budget_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };

        const runBusy = function (btn, busyLabel, task) {
          if (!btn || btn.disabled) return;
          const label = btn.textContent;
          btn.disabled = true;
          btn.textContent = busyLabel;
          Promise.resolve().then(task).then(function () {
            btn.disabled = false;
            btn.textContent = label;
          }, function (e) {
            btn.disabled = false;
            btn.textContent = label;
            showErr("操作失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };

        const saveBtn = m.modal.querySelector("#fin_budget_save");
        if (saveBtn) saveBtn.onclick = function () {
          if (saveBtn.disabled) return;
          if (!canWrite) { showErr("您的角色為唯讀，無法儲存。"); return; }
          runBusy(saveBtn, "儲存中…", function () {
            return Model.saveBudget(db, cid, { year: year, items: collect() }, { uid: context.uid, name: context.name })
              .then(function () { toast("已儲存 " + year + " 年度預算"); });
          });
        };
        const excelBtn = m.modal.querySelector("#fin_budget_excel");
        if (excelBtn) excelBtn.onclick = function () {
          if (Export.budgetToExcel({ communityName: cName, year: year, rows: collect() })) toast("已匯出 Excel");
        };
        const pdfBtn = m.modal.querySelector("#fin_budget_pdf");
        if (pdfBtn) pdfBtn.onclick = function () {
          runBusy(pdfBtn, "產生中…", function () {
            return Export.budgetToPdf({
              communityName: cName, year: year, rows: collect(),
              exportedBy: String(context.name || "").trim()
            }).then(function (ok) {
              if (ok) toast("已產生 PDF");
            });
          });
        };
        const printBtn = m.modal.querySelector("#fin_budget_print");
        if (printBtn) printBtn.onclick = function () {
          runBusy(printBtn, "準備中…", function () {
            const printEl = document.createElement("div");
            printEl.className = "fin-print";
            printEl.innerHTML = Export.buildBudgetPrintHtml({ communityName: cName, year: year, rows: collect() });
            return Export.printNode(printEl).then(function (ok) {
              if (!ok) showErr("列印視窗開啟失敗，請改用「下載 PDF」。");
            });
          });
        };

        const suggestBtn = m.modal.querySelector("#fin_budget_suggest");
        if (suggestBtn) suggestBtn.onclick = function () {
          const s = suggestBudgetRows(year);
          if (!s.hasAny) {
            showErr(s.year + " 年度查無實際收支資料，無法產生建議金額。");
            return;
          }
          m.modal.querySelectorAll("[data-budget-amount]").forEach(function (el) {
            const kind = el.getAttribute("data-kind") === "expense" ? "expense" : "income";
            const cat = el.getAttribute("data-cat");
            const hit = s.rows.find(function (r) { return r.kind === kind && r.category === cat; });
            el.value = hit && hit.amount ? String(hit.amount) : "";
          });
          if (totalsEl) totalsEl.innerHTML = budgetTotalsHtml(collect());
          showErr("");
          toast("已依 " + s.year + " 年度實際收支帶入建議金額");
        };
      };

      /* ---------------- 對象名單 / 設定 ---------------- */

      /** 統計某類型（收入 / 支出）各對象的使用筆數與金額 */
      const targetUsage = function (kind) {
        const wantExpense = kind === "expense";
        const map = {};
        state.tx.forEach(function (t) {
          const isExpense = t.kind === "expense";
          if (wantExpense ? !isExpense : isExpense) return;
          const v = String(t.target || "").trim() || "未填對象";
          if (!map[v]) map[v] = { count: 0, amount: 0 };
          map[v].count += 1;
          map[v].amount += toNum(t.amount, 0);
        });
        return map;
      };

      const renderTargetPanel = function (kind) {
        const meta = KIND[kind];
        const key = TARGET_KEYS[kind];
        const manual = cfgList(key);
        // 收入名單自動帶入目前社區的住戶與委員帳號
        const autoRows = kind === "income"
          ? state.residents.map(function (r) {
            return { label: r.label, tag: r.isCommittee ? "委員" : "住戶", auto: true, idx: -1 };
          })
          : [];
        const autoLabels = autoRows.map(function (r) { return r.label; });
        const rows = autoRows.concat(
          manual
            .map(function (v, i) { return { label: v, tag: "自訂", auto: false, idx: i }; })
            .filter(function (r) { return autoLabels.indexOf(r.label) === -1; })
        );

        const usage = targetUsage(kind);
        const totalAmt = Object.keys(usage).reduce(function (a, k) { return a + usage[k].amount; }, 0);
        const knownLabels = rows.map(function (r) { return r.label; });
        const unusedExtra = Object.keys(usage)
          .filter(function (v) { return v !== "未填對象" && knownLabels.indexOf(v) === -1; })
          .sort();

        const targetRowHtml = function (row) {
          const u = usage[row.label] || { count: 0, amount: 0 };
          const pct = totalAmt > 0 ? (u.amount / totalAmt) * 100 : 0;
          const tagColor = row.auto
            ? (row.tag === "委員" ? "background:rgba(245,158,11,.16);color:#b45309;" : "background:rgba(29,78,216,.12);color:#1d4ed8;")
            : "background:rgba(17,24,39,.06);color:#6b7280;";
          let ops = "";
          if (row.auto) {
            ops = '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">住戶帳號</span>';
          } else if (canWrite) {
            ops = '<button class="btn btn-sm" type="button" data-fin-tgt-up="' + esc(kind) + '" data-fin-tgt-idx="' + row.idx + '"' + (row.idx === 0 ? " disabled" : "") + ">↑</button>" +
              '<button class="btn btn-sm" type="button" data-fin-tgt-down="' + esc(kind) + '" data-fin-tgt-idx="' + row.idx + '"' + (row.idx === manual.length - 1 ? " disabled" : "") + ">↓</button>" +
              '<button class="btn btn-sm" type="button" data-fin-tgt-rename="' + esc(kind) + '" data-fin-tgt-idx="' + row.idx + '">改名</button>' +
              '<button class="btn btn-sm btn-danger" type="button" data-fin-tgt-del="' + esc(kind) + '" data-fin-tgt-idx="' + row.idx + '">刪除</button>';
          } else {
            ops = '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>';
          }
          return "<tr>" +
            '<td><span class="fin-tag" style="' + tagColor + '">' + esc(row.tag) + "</span> " + esc(row.label) + "</td>" +
            '<td class="num">' + u.count + "</td>" +
            '<td class="num" style="color:' + meta.color + ';">' + fmtMoney(u.amount) + "</td>" +
            '<td class="num">' + pct.toFixed(2) + "%</td>" +
            '<td><div class="ops">' + ops + "</div></td>" +
            "</tr>";
        };

        const extraRowHtml = function (v) {
          const u = usage[v];
          const pct = totalAmt > 0 ? (u.amount / totalAmt) * 100 : 0;
          return "<tr>" +
            '<td><span class="fin-tag" style="background:rgba(245,158,11,.16);color:#b45309;">名單外</span> ' + esc(v) + "</td>" +
            '<td class="num">' + u.count + "</td>" +
            '<td class="num">' + fmtMoney(u.amount) + "</td>" +
            '<td class="num">' + pct.toFixed(2) + "%</td>" +
            '<td><div class="ops">' +
            (canWrite ? '<button class="btn btn-sm btn-primary" type="button" data-fin-tgt-addname="' + esc(kind) + '" data-fin-tgt-name="' + esc(v) + '">加入名單</button>'
              : '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));">唯讀</span>') +
            "</div></td>" +
            "</tr>";
        };

        const rowsHtml = rows.map(targetRowHtml).join("") + unusedExtra.map(extraRowHtml).join("");

        return "" +
          '<div class="fin-toolbar">' +
          '<div class="field" style="flex:1 1 240px;"><label>新增自訂' + esc(meta.label) + '對象</label>' +
          '<input type="text" data-fin-cfg-input="' + esc(key) + '" placeholder="' +
          (kind === "income" ? "非住戶對象，例如：管委會基金" : "例如：大大清潔公司") + '"/>' +
          "</div>" +
          (canWrite ? '<button class="btn btn-primary" type="button" data-fin-cfg-add="' + esc(key) + '">＋ 新增</button>' : "") +
          "</div>" +
          '<div class="fin-stat-grid">' +
          statCard(kind === "income" ? "住戶對象（自動）" : "對象數", String(kind === "income" ? autoRows.length : manual.length), meta.color) +
          statCard("自訂對象", String(manual.length), "#374151") +
          statCard("未在名單的對象", String(unusedExtra.length), unusedExtra.length ? "#b45309" : "#374151") +
          statCard("累計金額", fmtMoney(totalAmt), meta.color) +
          "</div>" +
          '<div class="fin-hint">' +
          (kind === "income"
            ? "「住戶」與「委員」對象由住戶造冊帳號自動帶入並即時同步，無法在此新增或刪除；自訂對象可自由維護。"
            : "對象名單可自行維護，並套用於支出明細的「對象」輸入選項。") +
          (canWrite ? "調整後立即儲存。" : "") +
          "</div>" +
          '<div class="fin-table-wrap"><table class="fin-table"><thead><tr>' +
          "<th>對象</th><th>筆數</th><th>金額</th><th>佔比</th>" +
          '<th style="text-align:left;">操作</th></tr></thead><tbody>' +
          (rowsHtml || '<tr><td colspan="5" class="fin-empty">尚無對象，請於上方新增，或由既有紀錄按「加入名單」帶入。</td></tr>') +
          "</tbody></table></div>";
      };

      const renderChipEditor = function (title, key, placeholder, color, hint) {
        const list = cfgList(key);
        return "" +
          '<div class="fin-cfg-block">' +
          '<div class="fin-cfg-hd">' +
          '<span class="fin-cfg-title">' + esc(title) + "</span>" +
          '<span class="fin-tag" style="background:' + esc(color) + '1f;color:' + esc(color) + ';">' + list.length + " 項</span>" +
          "</div>" +
          '<div class="fin-chips">' +
          (list.length
            ? list.map(function (v, i) {
              return '<span class="fin-chip">' + esc(v) +
                (canWrite ? '<button class="fin-chip-x" type="button" title="移除" aria-label="移除" data-fin-cfg-del="' + esc(key) + '" data-fin-cfg-idx="' + i + '">×</button>' : "") +
                "</span>";
            }).join("")
            : '<span class="fin-empty" style="padding:8px 0;">尚無項目</span>') +
          "</div>" +
          (canWrite
            ? '<div class="fin-cfg-add">' +
              '<input type="text" data-fin-cfg-input="' + esc(key) + '" placeholder="' + esc(placeholder) + '"/>' +
              '<button class="btn btn-sm btn-primary" type="button" data-fin-cfg-add="' + esc(key) + '">＋ 新增</button>' +
              "</div>"
            : "") +
          (hint ? '<div class="fin-hint">' + esc(hint) + "</div>" : "") +
          "</div>";
      };

      /** 催收通知函內容設定（留空時沿用系統預設用語） */
      const renderNoticeSettings = function () {
        const n = noticeCfg();
        const dis = canWrite ? "" : " disabled";
        const keys = window.NwFeeNotice && window.NwFeeNotice.tplKeys;
        const ta = "min-height:56px;resize:vertical;";
        return "" +
          '<section style="border:1px solid rgba(17,24,39,.1);border-radius:14px;padding:12px;">' +
          '<div style="font-weight:800;">催收通知函內容</div>' +
          '<div class="fin-hint">套用於「管理費」子分頁的催收通知函；留空時沿用系統預設用語' +
          (keys ? "。" + esc(keys.join(" ")) : "") + "</div>" +
          '<div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));margin-top:8px;">' +
          field("通知函標題", '<input type="text" data-fin-notice-field="docTitle" value="' + esc(n.docTitle) +
            '" placeholder="管理費催收通知函"' + dis + ' style="' + inputStyle + '"/>') +
          field("署名單位", '<input type="text" data-fin-notice-field="signer" value="' + esc(n.signer) +
            '" placeholder="預設：社區名稱 管理委員會"' + dis + ' style="' + inputStyle + '"/>') +
          field("洽詢方式", '<input type="text" data-fin-notice-field="contact" value="' + esc(n.contact) +
            '" placeholder="例如：管理中心 02-1234-5678"' + dis + ' style="' + inputStyle + '"/>') +
          field("繳納期限天數", '<input type="number" min="1" max="120" data-fin-notice-field="dueDays" value="' +
            esc(String(n.dueDays)) + '"' + dis + ' style="' + inputStyle + '"/>') +
          "</div>" +
          '<div style="display:grid;gap:10px;margin-top:10px;">' +
          field("主旨用語", '<textarea rows="2" data-fin-notice-field="subject" placeholder="留空：台端積欠本社區管理費計新台幣 {owe} 元整…"' +
            dis + ' style="' + inputStyle + ta + '">' + esc(n.subject) + "</textarea>") +
          field("第三點說明用語", '<textarea rows="2" data-fin-notice-field="closing" placeholder="留空：請於 {deadline} 前完成繳納…"' +
            dis + ' style="' + inputStyle + ta + '">' + esc(n.closing) + "</textarea>") +
          field("備註", '<textarea rows="2" data-fin-notice-field="note" placeholder="例如：可至管理中心臨櫃繳納"' +
            dis + ' style="' + inputStyle + ta + '">' + esc(n.note) + "</textarea>") +
          "</div>" +
          (canWrite
            ? '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">' +
              '<button class="btn btn-ghost" type="button" data-fin-notice-preview="1">預覽通知函</button>' +
              '<button class="btn btn-primary" type="button" data-fin-notice-save="1">儲存通知設定</button>' +
              "</div>"
            : '<div class="fin-hint">您的角色為唯讀，無法修改通知函內容。</div>') +
          "</section>";
      };

      /** PDF 匯出抬頭設定：LOGO、表單編號格式、副標語 */
      const renderPdfHeaderSettings = function () {
        const h = pdfHeaderCfg();
        const dis = canWrite ? "" : " disabled";
        const codeFields = [
          ["day", "日報表", h.formCodes.day],
          ["month", "月報表", h.formCodes.month],
          ["year", "年報表", h.formCodes.year],
          ["custom", "區間報表", h.formCodes.custom]
        ];
        const detailFields = [
          ["income", "收入明細", h.detailFormCodes.income],
          ["expense", "支出明細", h.detailFormCodes.expense]
        ];
        const markLines = splitTwoLines(cName);
        const logoPreview = h.logo
          ? '<img src="' + esc(h.logo) + '" data-fin-hdr-logo data-logo="' + esc(h.logo) +
            '" style="width:40px;height:40px;object-fit:contain;border-radius:8px;border:1px solid #e5e7eb;"/>'
          : '<div data-fin-hdr-logo data-logo="" style="width:40px;height:40px;border-radius:8px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;line-height:1.1;' +
            'background:linear-gradient(180deg,#c62828 0%,#d32f2f 45%,#b71c1c 100%);color:#fff;font-weight:900;font-size:11px;">' +
            esc(markLines[0]) + '<br>' + esc(markLines[1]) + '</div>';
        return "" +
          '<section style="border:1px solid rgba(17,24,39,.1);border-radius:14px;padding:12px;">' +
          '<div style="font-weight:800;">PDF 匯出抬頭設定</div>' +
          '<div class="fin-hint">套用於「報表匯出」與「收入／支出明細」的 PDF；表單編號格式為「公司代號-社區代號-表單代號-日期」，例如 NW-' +
            esc(String(state.communityCode || "A105")) + '-D-20261119。社區代號留空時自動採用社區帳號代號。</div>' +
          '<div style="display:flex;gap:14px;align-items:center;margin-top:10px;">' +
          logoPreview +
          '<div style="flex:1;min-width:0;">' +
          '<div style="font-size:12px;font-weight:700;color:#374151;margin-bottom:4px;">LOGO</div>' +
          '<div style="display:flex;gap:8px;align-items:center;">' +
          '<label class="btn btn-ghost" style="margin:0;">' +
          '<input type="file" accept="image/*" data-fin-hdr-logo-upload' + dis +
          ' style="display:none;"/><span data-fin-hdr-upload-label>' + (h.logo ? "更換 LOGO" : "上傳 LOGO") + "</span>" +
          "</label>" +
          (h.logo && canWrite ? '<button class="btn btn-ghost" type="button" data-fin-hdr-logo-clear>移除</button>' : "") +
          '<span class="fin-hint" style="margin:0;">建議尺寸 120×120 以上，PNG 透明背景</span>' +
          "</div></div></div>" +
          '<div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));margin-top:12px;">' +
          field("公司代號", '<input type="text" data-fin-hdr-company value="' + esc(h.companyCode) +
            '" placeholder="NW" maxlength="20"' + dis + ' style="' + inputStyle + '"/>') +
          field("社區代號", '<input type="text" data-fin-hdr-community value="' + esc(h.communityCode) +
            '" placeholder="' + esc(String(state.communityCode || "留空採用社區帳號")) + '" maxlength="20"' + dis + ' style="' + inputStyle + '"/>') +
          "</div>" +
          '<div style="font-size:12px;font-weight:800;color:#374151;margin-top:12px;">報表表單代號</div>' +
          '<div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));margin-top:6px;">' +
          codeFields.map(function (c) {
            return field(c[1], '<input type="text" data-fin-hdr-code="' + c[0] + '" value="' + esc(c[2]) +
              '" maxlength="10"' + dis + ' style="' + inputStyle + '"/>');
          }).join("") +
          "</div>" +
          '<div style="font-size:12px;font-weight:800;color:#374151;margin-top:12px;">明細表單代號</div>' +
          '<div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));margin-top:6px;">' +
          detailFields.map(function (c) {
            return field(c[1], '<input type="text" data-fin-hdr-code="' + c[0] + '" value="' + esc(c[2]) +
              '" maxlength="10"' + dis + ' style="' + inputStyle + '"/>');
          }).join("") +
          "</div>" +
          '<div style="margin-top:12px;">' +
          field("副標語", '<input type="text" data-fin-hdr-subtitle value="' + esc(h.subtitle) +
            '" placeholder="QAi生活網　財報系統產出" maxlength="60"' + dis + ' style="' + inputStyle + '"/>') +
          "</div>" +
          (canWrite
            ? '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">' +
              '<button class="btn btn-ghost" type="button" data-fin-hdr-reset>恢復預設</button>' +
              '<button class="btn btn-primary" type="button" data-fin-hdr-save>儲存抬頭設定</button>' +
              "</div>"
            : '<div class="fin-hint">您的角色為唯讀，無法修改抬頭設定。</div>') +
          "</section>";
      };

      const renderSettingsPanel = function () {
        const updated = state.configUpdatedAt
          ? "最後更新：" + esc(state.configUpdatedAt)
          : "尚未儲存自訂設定，目前使用系統預設值";
        const enableVal = enableDateForInput();
        const enableHint = state.communityCreatedAt
          ? "目前套用：<b>" + esc(enableDate() || "未限制") + "</b>（未設定時預設為社區帳號創建日期 " + esc(state.communityCreatedAt) + "）"
          : "目前套用：<b>" + esc(enableDate() || "未限制") + "</b>";
        return "" +
          '<div class="fin-toolbar" style="justify-content:space-between;">' +
          '<div class="fin-hint" style="font-weight:800;">' + updated + "</div>" +
          "</div>" +
          '<div style="display:grid;gap:12px;">' +
          '<section style="border:1px solid rgba(17,24,39,.1);border-radius:14px;padding:12px;">' +
          '<div style="font-weight:800;">財報系統功能啟用日期</div>' +
          '<div class="fin-hint">所有報表的「已發生日期」自啟用日期起算，早於啟用日期的期間不會列在報表選項中；未設定時預設為社區帳號創建日期。</div>' +
          '<div class="field" style="max-width:240px;margin-top:8px;"><label>啟用日期</label>' +
          '<input type="date" data-fin-enable-date value="' + esc(enableVal) + '"' + (canWrite ? "" : " disabled") + ' style="' + inputStyle + '"/></div>' +
          '<div class="fin-hint" style="margin-top:4px;">' + enableHint + "</div>" +
          "</section>" +
          (function () {
            const feeStartVal = String((state.config && state.config.feeStartMonth) || "").trim();
            const feeStartHint = feeStartVal
              ? "目前統一預設：<b>" + esc(feeStartVal) + "</b>（個別住戶或費用名目若已設定起算月份，會以各自的設定為優先）"
              : "目前未設定（不限制起算月份）；個別住戶或費用名目可於各自的設定中指定起算月份。";
            return '<section style="border:1px solid rgba(17,24,39,.1);border-radius:14px;padding:12px;">' +
              '<div style="font-weight:800;">管理費／費用名目起算月份</div>' +
              '<div class="fin-hint">統一設定管理費與費用名目的預設起算月份（該月起算前的期間不列入應收）；個別住戶或名目可於各自的設定中自訂覆寫。</div>' +
              '<div class="field" style="max-width:240px;margin-top:8px;"><label>起算月份</label>' +
              '<input type="month" data-fin-fee-start-month value="' + esc(feeStartVal) + '"' + (canWrite ? "" : " disabled") + ' style="' + inputStyle + '"/></div>' +
              '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">' +
              (canWrite
                ? '<button class="btn btn-ghost" type="button" data-fin-fee-start-month-clear>清除</button>' +
                  '<button class="btn btn-primary" type="button" data-fin-fee-start-apply>套用至所有住戶</button>'
                : "") +
              "</div>" +
              '<div class="fin-hint" style="margin-top:4px;">' + feeStartHint + "</div>" +
              "</section>";
          })() +
          renderNoticeSettings() +
          renderPdfHeaderSettings() +
          renderChipEditor("收入類別", "incomeCategories", "例如：管理費", "#15803d", "套用於收入明細的類別選項。") +
          renderChipEditor("支出類別", "expenseCategories", "例如：水電費", "#b91c1c", "套用於支出明細的類別選項。") +
          renderChipEditor("帳本類型", "bookTypes", "例如：活存", "#7c3aed", "套用於「銀行明細」新增／編輯帳本的「類型」選項。移除既有類型不會改動已建立的帳本。") +
          "</div>" +
          '<div class="fin-hint">「收入名單」會自動帶入住戶造冊中的住戶與委員帳號；財報對象名單請至「收入名單」「支出名單」子分頁維護。以上設定於修改後立即寫入雲端並同步至所有裝置' +
          (canWrite ? "。" : "；您的角色為唯讀，無法修改。") + "</div>";
      };

      /* ---------------- 事件綁定 ---------------- */

      const bindEvents = function () {
        /* 財報全螢幕：切換後寫入 state，重新渲染仍維持；僅再按此鈕（或 Esc）退出 */
        const fsBtn = container.querySelector("[data-fin-fullscreen]");
        if (fsBtn) fsBtn.onclick = function () {
          const page = container.querySelector(".fin-page");
          if (!page) return;
          state.fullscreen = !state.fullscreen;
          page.classList.toggle("fin-fullscreen", state.fullscreen);
          fsBtn.innerHTML = state.fullscreen ? fsExitSvg() : fsExpandSvg();
          fsBtn.setAttribute("title", state.fullscreen ? "結束全螢幕" : "全螢幕");
          fsBtn.setAttribute("aria-label", state.fullscreen ? "結束全螢幕" : "全螢幕");
        };
        if (!container._finFsKey) {
          container._finFsKey = function (e) {
            if (e.key !== "Escape" && e.key !== "Esc") return;
            if (!document.querySelector(".fin-page.fin-fullscreen")) return;
            const b = document.querySelector("[data-fin-fullscreen]");
            if (b) b.click();
          };
          document.addEventListener("keydown", container._finFsKey);
        }

        container.querySelectorAll("[data-fin-filter]").forEach(function (el) {
          const kind = el.getAttribute("data-fin-filter");
          const key = el.getAttribute("data-fin-key");
          const handler = function () {
            if (!state.filters[kind]) state.filters[kind] = {};
            state.filters[kind][key] = el.type === "checkbox" ? !!el.checked : String(el.value || "");
            if (key === "q") {
              refreshList(kind);
            } else {
              render();
            }
          };
          if (key === "q") el.addEventListener("input", handler);
          else el.addEventListener("change", handler);
        });

        container.querySelectorAll("[data-fin-clear]").forEach(function (btn) {
          btn.onclick = function () {
            const kind = btn.getAttribute("data-fin-clear");
            state.filters[kind] = kind === "bank"
              ? { month: todayStr().slice(0, 7), q: "" }
              : (kind === "unpaid"
                ? { q: "", cat: "" }
                : { month: "", category: "", q: "", target: "", from: "", to: "", noBook: false });
            render();
          };
        });

        /* 欠費明細：匯出 Excel／PDF、列印（皆依目前篩選結果） */
        container.querySelectorAll("[data-fin-unpaid-xlsx]").forEach(function (btn) {
          btn.onclick = function () { exportUnpaidExcel(); };
        });
        container.querySelectorAll("[data-fin-unpaid-pdf]").forEach(function (btn) {
          btn.onclick = function () {
            const res = unpaidData();
            if (!res.rows.length) { toast("目前沒有符合條件的欠費資料", true); return; }
            const old = btn.textContent;
            btn.disabled = true;
            btn.textContent = "產生中…";
            Export.unpaidToPdf(unpaidExportOpts(res)).then(function (ok) {
              if (ok) toast("已產生 PDF");
            }).catch(function () {
              toast("匯出失敗，請稍後再試", true);
            }).then(function () {
              btn.disabled = false;
              btn.textContent = old;
            });
          };
        });
        container.querySelectorAll("[data-fin-unpaid-print]").forEach(function (btn) {
          btn.onclick = function () {
            const res = unpaidData();
            if (!res.rows.length) { toast("目前沒有符合條件的欠費資料", true); return; }
            const printEl = document.createElement("div");
            printEl.className = "fin-print";
            printEl.innerHTML = Export.buildUnpaidPrintHtml(unpaidExportOpts(res));
            Export.printNode(printEl).then(function (ok) {
              if (!ok) toast("列印視窗開啟失敗", true);
            });
          };
        });

        /* 欠繳看板排序 */
        container.querySelectorAll("[data-fin-sort]").forEach(function (btn) {
          btn.onclick = function () {
            state.arrearsSort = btn.getAttribute("data-fin-sort") || "owe";
            render();
          };
        });

        /* 帳本明細「財報」紀錄 → 跳回收支明細編輯 */
        container.querySelectorAll("[data-fin-jump]").forEach(function (btn) {
          btn.onclick = function () {
            const txId = btn.getAttribute("data-fin-jump");
            const row = state.tx.find(function (x) { return String(x.id) === String(txId); });
            if (!row) { toast("找不到對應的財報紀錄", true); return; }
            const kind = row.kind === "expense" ? "expense" : "income";
            state.tab = kind;
            state.filters[kind].q = "";
            render();
            setTimeout(function () { openTxModal(kind, row); }, 30);
          };
        });

        container.querySelectorAll("[data-fin-month-step]").forEach(function (btn) {
          btn.onclick = function () {
            const step = Number(btn.getAttribute("data-fin-month-step")) || 0;
            const cur = String((state.filters.bank || {}).month || "") || todayStr().slice(0, 7);
            state.filters.bank.month = shiftMonth(cur, step);
            render();
          };
        });
        container.querySelectorAll("[data-fin-month-cur]").forEach(function (btn) {
          btn.onclick = function () {
            state.filters.bank.month = todayStr().slice(0, 7);
            render();
          };
        });

        container.querySelectorAll("[data-fin-preset]").forEach(function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute("data-fin-preset");
            state.report.preset = id;
            const e = enableDate();
            if (id === "custom") {
              const y = yesterdayStr();
              let to = state.report.to && state.report.to <= y ? state.report.to : y;
              let from = state.report.from && state.report.from <= to ? state.report.from : to;
              if (e && from < e) from = e;
              if (from > to) to = from;
              state.report.from = from;
              state.report.to = to;
            } else {
              const opts = periodOptions(id, e);
              if (opts.length) Object.assign(state.report, rangeOfPeriod(id, opts[0]));
              else {
                const d = e || yesterdayStr();
                state.report.from = d;
                state.report.to = d;
              }
            }
            render();
          };
        });

        container.querySelectorAll("[data-fin-picker]").forEach(function (el) {
          el.addEventListener("change", function () {
            const kind = el.getAttribute("data-fin-picker");
            state.report.preset = kind;
            Object.assign(state.report, rangeOfPeriod(kind, String(el.value || "")));
            render();
          });
        });

        container.querySelectorAll("[data-fin-range]").forEach(function (el) {
          el.addEventListener("change", function () {
            const key = el.getAttribute("data-fin-range");
            const y = yesterdayStr();
            const e = enableDate();
            let v = String(el.value || "");
            if (v > y) v = y;
            if (e && v < e) v = e;
            state.report[key] = v;
            if (state.report.from && state.report.to && state.report.from > state.report.to) {
              if (key === "from") state.report.to = state.report.from;
              else state.report.from = state.report.to;
            }
            state.report.preset = "custom";
            render();
          });
        });

        container.querySelectorAll("[data-fin-report-note]").forEach(function (el) {
          el.addEventListener("input", function () {
            if (!state.report.notes) state.report.notes = {};
            state.report.notes[state.report.preset] = String(el.value || "");
          });
        });

        /* 重新產生備註：清除已儲存的備註，由系統依本期收支重新產生 */
        const regenBtn = container.querySelector("[data-fin-note-regen]");
        if (regenBtn) regenBtn.onclick = function () {
          if (state.report.notes) delete state.report.notes[state.report.preset];
          toast("已重新產生備註內容");
          render();
        };

        container.querySelectorAll("[data-fin-enable-date]").forEach(function (el) {
          el.addEventListener("change", function () {
            const v = String(el.value || "").trim();
            const next = currentConfig();
            next.enableDate = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
            saveConfig(next, next.enableDate ? "已設定報表啟用日期" : "已清除報表啟用日期");
          });
        });

        container.querySelectorAll("[data-fin-fee-start-month]").forEach(function (el) {
          el.addEventListener("change", function () {
            const v = String(el.value || "").trim();
            const next = currentConfig();
            next.feeStartMonth = /^\d{4}-\d{2}$/.test(v) ? v : "";
            saveConfig(next, next.feeStartMonth ? "已設定預設起算月份" : "已清除預設起算月份");
          });
        });
        container.querySelectorAll("[data-fin-fee-start-month-clear]").forEach(function (btn) {
          btn.onclick = function () {
            const next = currentConfig();
            next.feeStartMonth = "";
            saveConfig(next, "已清除預設起算月份");
          };
        });
        /* 套用至所有住戶：將目前設定的起算月份寫入每位住戶的管理費與費用名目 */
        container.querySelectorAll("[data-fin-fee-start-apply]").forEach(function (btn) {
          btn.onclick = function () {
            const input = container.querySelector("[data-fin-fee-start-month]");
            const month = String((input && input.value) || "").trim();
            if (!/^\d{4}-\d{2}$/.test(month)) { toast("請先設定起算月份", true); return; }
            const targets = state.residents.filter(function (r) {
              const f = feeOf(r.id);
              return (f && toNum(f.amount, 0) > 0) || extraItemsOf(r.id).length > 0;
            });
            if (!targets.length) { toast("沒有可更新的住戶費用設定"); return; }
            confirmDialog({
              title: "統一更新起算月份",
              message: "確定將 " + targets.length + " 戶住戶的管理費與費用名目起算月份更新為「" + month + "」？\n此動作會覆寫各住戶已自訂的起算月份。",
              okText: "確定更新"
            }).then(function (ok) {
              if (!ok) return;
              btn.disabled = true;
              const prevText = btn.textContent;
              btn.textContent = "更新中…";
              const jobs = targets.map(function (r) {
                const f = feeOf(r.id);
                const tasks = [];
                if (f && toNum(f.amount, 0) > 0) {
                  tasks.push(Model.saveFee(db, cid, {
                    userId: r.id,
                    unit: r.unit,
                    name: r.name,
                    amount: toNum(f.amount, 0),
                    startMonth: month,
                    note: String(f.note || "")
                  }, { uid: context.uid, name: context.name }));
                }
                const items = extraItemsOf(r.id);
                if (items.length) {
                  tasks.push(Model.saveFeeExtra(db, cid, {
                    userId: r.id,
                    unit: r.unit,
                    name: r.name,
                    items: items.map(function (it) {
                      return {
                        category: it.category,
                        amount: it.amount,
                        startMonth: month,
                        note: it.note,
                        spaces: it.spaces
                      };
                    })
                  }, { uid: context.uid, name: context.name }));
                }
                return Promise.all(tasks);
              });
              Promise.all(jobs).then(function () {
                if (String((state.config && state.config.feeStartMonth) || "") !== month) {
                  const nextConf = currentConfig();
                  nextConf.feeStartMonth = month;
                  state.config.feeStartMonth = month;
                  Model.saveConfig(db, cid, nextConf, { uid: context.uid, name: context.name }).catch(function () {});
                }
                toast("已更新 " + targets.length + " 戶起算月份");
                render();
              }).catch(function (e) {
                btn.disabled = false;
                btn.textContent = prevText;
                toast("更新失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
              });
            });
          };
        });

        container.querySelectorAll("[data-fin-add]").forEach(function (btn) {
          btn.onclick = function () {
            const kind = btn.getAttribute("data-fin-add");
            if (kind === "bank") openBankModal(null);
            else openTxModal(kind, null);
          };
        });
        container.querySelectorAll("[data-fin-edit]").forEach(function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute("data-fin-edit");
            const row = state.tx.find(function (t) { return t.id === id; });
            if (row) openTxModal(row.kind, row);
          };
        });
        container.querySelectorAll("[data-fin-del]").forEach(function (btn) {
          btn.onclick = function () { removeTx(btn.getAttribute("data-fin-del")); };
        });
        container.querySelectorAll("[data-fin-del-sel]").forEach(function (btn) {
          btn.onclick = function () { removeSelectedTx(btn.getAttribute("data-fin-del-sel")); };
        });
        bindTxChecks("income");
        bindTxChecks("expense");
        container.querySelectorAll("[data-fin-shot]").forEach(function (btn) {
          btn.onclick = function () { openShotModal(btn.getAttribute("data-fin-shot")); };
        });
        container.querySelectorAll("[data-fin-log]").forEach(function (btn) {
          btn.onclick = function () { openTxLogModal(btn.getAttribute("data-fin-log")); };
        });

        container.querySelectorAll("[data-fin-edit-bank]").forEach(function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute("data-fin-edit-bank");
            const row = state.bank.find(function (b) { return b.id === id; });
            if (row) openBankModal(row);
          };
        });
        container.querySelectorAll("[data-fin-del-bank]").forEach(function (btn) {
          btn.onclick = function () { removeBank(btn.getAttribute("data-fin-del-bank")); };
        });

        /* 管理費／自訂名目列表按鈕（列內編輯／清除／通知／車位，初次渲染） */
        bindFeeListActions();
        bindFeeCells();
        /* 費用面板搜尋：即時篩選住戶列（編號／戶號／姓名），適用總覽與管理費／自訂名目子分頁 */
        container.querySelectorAll("[data-fin-fee-q]").forEach(function (el) {
          el.addEventListener("input", function () {
            state.feeQ = String(el.value || "");
            refreshFeeOverview();
            refreshFeeList();
          });
        });

        container.querySelectorAll("[data-fin-fee-subtab]").forEach(function (btn) {
          btn.onclick = function () {
            state.feeSubTab = btn.getAttribute("data-fin-fee-subtab") || "base";
            render();
          };
        });
        container.querySelectorAll("[data-fin-space-pick]").forEach(function (btn) {
          const rid = btn.getAttribute("data-fin-space-pick");
          const cat = btn.getAttribute("data-fin-space-pick-cat") || "";
          btn.onclick = function (e) {
            if (e) e.stopPropagation();
            openSpacePicker(btn, parkingSelOf(cat), itemSpacesOf(rid, cat), function (arr) {
              saveFeeItem(rid, cat, { spaces: arr }).then(function () {
                toast("已更新車位編號");
              }).catch(function (err) {
                toast("更新失敗：" + (err && err.message ? err.message : "請稍後再試"), true);
              });
            });
          };
        });
        container.querySelectorAll("[data-fin-fee-cat-manage]").forEach(function (btn) {
          btn.onclick = function () { openFeeCatModal(); };
        });
        container.querySelectorAll("[data-fin-fee-pdf]").forEach(function (btn) {
          btn.onclick = async function () {
            btn.disabled = true;
            const old = btn.textContent;
            btn.textContent = "產生中…";
            try {
              const ok = await exportFeeSubTabPdf();
              if (ok) toast("已產生 PDF");
            } catch (e) {
              console.warn("[finance] fee pdf export failed", e);
              toast("匯出失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
            } finally {
              btn.disabled = false;
              btn.textContent = old;
            }
          };
        });

        /* 帳本 */

        container.querySelectorAll("[data-fin-add-book]").forEach(function (btn) {
          btn.onclick = function () { openBookModal(null); };
        });
        container.querySelectorAll("[data-fin-book-open]").forEach(function (btn) {
          btn.onclick = function () {
            state.activeBookId = btn.getAttribute("data-fin-book-open");
            state.filters.bank.q = "";
            render();
          };
        });
        container.querySelectorAll("[data-fin-book-back]").forEach(function (btn) {
          btn.onclick = function () {
            state.activeBookId = "";
            state.filters.bank.q = "";
            render();
          };
        });
        container.querySelectorAll("[data-fin-book-edit]").forEach(function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute("data-fin-book-edit");
            const row = state.books.find(function (bk) { return bk.id === id; });
            if (row) openBookModal(row);
          };
        });
        container.querySelectorAll("[data-fin-book-del]").forEach(function (btn) {
          btn.onclick = function () { removeBookConfirm(btn.getAttribute("data-fin-book-del")); };
        });

        container.querySelectorAll("[data-fin-export]").forEach(function (btn) {
          btn.onclick = function () { doExportExcel(btn.getAttribute("data-fin-export")); };
        });
        container.querySelectorAll("[data-fin-tx-pdf]").forEach(function (btn) {
          btn.onclick = function () { openTxPdfModal(btn.getAttribute("data-fin-tx-pdf")); };
        });
        container.querySelectorAll("[data-fin-print-tx]").forEach(function (btn) {
          btn.onclick = function () { printTx(btn.getAttribute("data-fin-print-tx")); };
        });
        const pdfBtn = container.querySelector("[data-fin-pdf]");
        if (pdfBtn) pdfBtn.onclick = function () { doExportPdf(); };

        const budgetBtn = container.querySelector("[data-fin-budget]");
        if (budgetBtn) budgetBtn.onclick = function () { openBudgetModal(); };

        const backupBtn = container.querySelector("[data-fin-backup]");
        if (backupBtn) backupBtn.onclick = function () { openBackupModal(); };

        const auditBtn = container.querySelector("[data-fin-audit]");
        if (auditBtn) auditBtn.onclick = function () { openAuditModal(); };

        const feeBatchBtn = container.querySelector("[data-fin-fee-batch]");
        if (feeBatchBtn) feeBatchBtn.onclick = function () {
          openFeeBatchModal(feeBatchBtn.getAttribute("data-fin-fee-batch-cat") || "");
        };

        const noticeBatchBtn = container.querySelector("[data-fin-notice-batch]");
        if (noticeBatchBtn) noticeBatchBtn.onclick = function () { openNoticeBatchModal(); };

        const feeImportBtn = container.querySelector("[data-fin-fee-import]");
        if (feeImportBtn) feeImportBtn.onclick = function () {
          openFeeImportModal(feeImportBtn.getAttribute("data-fin-fee-import-cat") || "");
        };

        const noticeSaveBtn = container.querySelector("[data-fin-notice-save]");
        if (noticeSaveBtn) noticeSaveBtn.onclick = function () {
          const next = currentConfig();
          next.notice = readNoticeForm();
          saveConfig(next, "已儲存催收通知設定");
        };
        const noticePreviewBtn = container.querySelector("[data-fin-notice-preview]");
        if (noticePreviewBtn) noticePreviewBtn.onclick = function () {
          openNoticePreview(readNoticeForm());
        };

        /* PDF 抬頭設定 */
        const hdrSaveBtn = container.querySelector("[data-fin-hdr-save]");
        if (hdrSaveBtn) hdrSaveBtn.onclick = function () {
          const next = currentConfig();
          next.pdfHeader = readPdfHeaderForm();
          saveConfig(next, "已儲存 PDF 抬頭設定");
        };
        const hdrResetBtn = container.querySelector("[data-fin-hdr-reset]");
        if (hdrResetBtn) hdrResetBtn.onclick = function () {
          const next = currentConfig();
          next.pdfHeader = Model.normalizePdfHeader(DEFAULT_CONFIG.pdfHeader);
          saveConfig(next, "已恢復 PDF 抬頭預設值");
        };
        const hdrLogoUpload = container.querySelector("[data-fin-hdr-logo-upload]");
        if (hdrLogoUpload) hdrLogoUpload.onchange = function () {
          const file = hdrLogoUpload.files && hdrLogoUpload.files[0];
          if (!file) return;
          if (file.size > 500 * 1024) { toast("LOGO 圖片請小於 500KB", true); hdrLogoUpload.value = ""; return; }
          const reader = new FileReader();
          reader.onload = function () {
            const dataUrl = String(reader.result || "");
            const logoEl = container.querySelector("[data-fin-hdr-logo]");
            if (logoEl) {
              logoEl.outerHTML = '<img src="' + esc(dataUrl) + '" data-fin-hdr-logo data-logo="' + esc(dataUrl) +
                '" style="width:40px;height:40px;object-fit:contain;border-radius:8px;border:1px solid #e5e7eb;"/>';
            }
            const clearBtn = container.querySelector("[data-fin-hdr-logo-clear]");
            if (clearBtn) clearBtn.style.display = "";
            const uploadLabel = container.querySelector("[data-fin-hdr-upload-label]");
            if (uploadLabel) uploadLabel.textContent = "更換 LOGO";
          };
          reader.onerror = function () { toast("LOGO 讀取失敗", true); };
          reader.readAsDataURL(file);
        };
        const hdrLogoClear = container.querySelector("[data-fin-hdr-logo-clear]");
        if (hdrLogoClear) hdrLogoClear.onclick = function () {
          const logoEl = container.querySelector("[data-fin-hdr-logo]");
          if (logoEl) {
            const cl = splitTwoLines(cName);
            logoEl.outerHTML = '<div data-fin-hdr-logo data-logo="" style="width:40px;height:40px;border-radius:8px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;line-height:1.1;' +
              'background:linear-gradient(180deg,#c62828 0%,#d32f2f 45%,#b71c1c 100%);color:#fff;font-weight:900;font-size:11px;">' +
              esc(cl[0]) + '<br>' + esc(cl[1]) + '</div>';
          }
          hdrLogoClear.style.display = "none";
          const uploadLabel = container.querySelector("[data-fin-hdr-upload-label]");
          if (uploadLabel) uploadLabel.textContent = "上傳 LOGO";
          if (hdrLogoUpload) hdrLogoUpload.value = "";
        };

        const recurringBtn = container.querySelector("[data-fin-recurring]");
        if (recurringBtn) recurringBtn.onclick = function () { openRecurringModal(); };

        /* 下拉式按鈕：點選任一項目後收合選單 */
        container.querySelectorAll(".fin-menu-item").forEach(function (item) {
          item.addEventListener("click", function () {
            const menu = item.closest("details.fin-menu");
            if (menu) menu.open = false;
          });
        });

        /* 點擊面板外部時收合（僅註冊一次） */
        if (!window.__nwFinDropdownTap) {
          window.__nwFinDropdownTap = true;
          document.addEventListener("click", function (e) {
            const t = e.target;
            if (!(t && t.closest && t.closest("details.fin-filter"))) {
              document.querySelectorAll("details.fin-filter[open]").forEach(function (d) { d.open = false; });
            }
            if (!(t && t.closest && t.closest("details.fin-menu"))) {
              document.querySelectorAll("details.fin-menu[open]").forEach(function (d) { d.open = false; });
            }
          });
        }

        const importBtn = container.querySelector("[data-fin-import]");
        if (importBtn) importBtn.onclick = function () { openImportModal(); };

        container.querySelectorAll("[data-fin-import-tx]").forEach(function (btn) {
          btn.onclick = function () { openImportModal(btn.getAttribute("data-fin-import-tx")); };
        });

        container.querySelectorAll("[data-fin-reconcile]").forEach(function (btn) {
          btn.onclick = function () {
            const id = btn.getAttribute("data-fin-reconcile");
            const row = state.books.find(function (bk) { return bk.id === id; });
            if (row) openReconcileModal(row);
          };
        });

        /* 設定 / 類別名單 */

        const findCfgInput = function (key) {
          return container.querySelector('[data-fin-cfg-input="' + key + '"]');
        };
        container.querySelectorAll("[data-fin-cfg-add]").forEach(function (btn) {
          btn.onclick = function () {
            const key = btn.getAttribute("data-fin-cfg-add");
            const input = findCfgInput(key);
            cfgAddItem(key, input ? input.value : "");
          };
        });
        container.querySelectorAll("[data-fin-cfg-input]").forEach(function (input) {
          input.addEventListener("keydown", function (e) {
            if (e.key !== "Enter") return;
            e.preventDefault();
            cfgAddItem(input.getAttribute("data-fin-cfg-input"), input.value);
          });
        });
        container.querySelectorAll("[data-fin-cfg-del]").forEach(function (btn) {
          btn.onclick = function () {
            cfgRemoveAt(btn.getAttribute("data-fin-cfg-del"), Number(btn.getAttribute("data-fin-cfg-idx")));
          };
        });
        container.querySelectorAll("[data-fin-cat-up]").forEach(function (btn) {
          btn.onclick = function () { cfgMove(targetKeyOf(btn.getAttribute("data-fin-cat-up")), Number(btn.getAttribute("data-fin-cat-idx")), -1); };
        });
        container.querySelectorAll("[data-fin-cat-down]").forEach(function (btn) {
          btn.onclick = function () { cfgMove(targetKeyOf(btn.getAttribute("data-fin-cat-down")), Number(btn.getAttribute("data-fin-cat-idx")), 1); };
        });
        container.querySelectorAll("[data-fin-cat-rename]").forEach(function (btn) {
          btn.onclick = function () { cfgRename(targetKeyOf(btn.getAttribute("data-fin-cat-rename")), Number(btn.getAttribute("data-fin-cat-idx"))); };
        });
        container.querySelectorAll("[data-fin-cat-del]").forEach(function (btn) {
          btn.onclick = function () { cfgRemoveAt(targetKeyOf(btn.getAttribute("data-fin-cat-del")), Number(btn.getAttribute("data-fin-cat-idx"))); };
        });
        container.querySelectorAll("[data-fin-cat-addname]").forEach(function (btn) {
          btn.onclick = function () { cfgAddItem(targetKeyOf(btn.getAttribute("data-fin-cat-addname")), btn.getAttribute("data-fin-cat-name")); };
        });
      };

      /* ---------------- 設定寫入 ---------------- */

      const targetKeyOf = function (kind) {
        return TARGET_KEYS[kind] || "incomeTargets";
      };

      /** 立即寫入設定（樂觀更新 UI，失敗時還原） */
      const saveConfig = function (next, okMsg) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const prev = currentConfig();
        state.config = {
          incomeCategories: (next.incomeCategories || []).slice(),
          expenseCategories: (next.expenseCategories || []).slice(),
          bookTypes: (next.bookTypes || cfgList("bookTypes")).slice(),
          incomeTargets: (next.incomeTargets || []).slice(),
          expenseTargets: (next.expenseTargets || []).slice(),
          feeCategories: (next.feeCategories || cfgList("feeCategories")).slice(),
          feeParkingSel: Model.normalizeFeeParkingSel(
            next.feeParkingSel != null ? next.feeParkingSel : (state.config && state.config.feeParkingSel)),
          recurring: (Array.isArray(next.recurring) ? next.recurring : cfgList("recurring")).map(function (it) { return Object.assign({}, it); }),
          notice: Model.normalizeNotice(Object.assign({}, (state.config && state.config.notice) || {}, next.notice || {})),
          pdfHeader: Model.normalizePdfHeader(Object.assign({}, (state.config && state.config.pdfHeader) || {}, next.pdfHeader || {})),
          pdfSigns: Model.normalizePdfSigns(next.pdfSigns != null ? next.pdfSigns : ((state.config && state.config.pdfSigns) || DEFAULT_CONFIG.pdfSigns)),
          enableDate: String(next.enableDate != null ? next.enableDate : ((state.config && state.config.enableDate) || "")),
          feeStartMonth: String(next.feeStartMonth != null ? next.feeStartMonth : ((state.config && state.config.feeStartMonth) || ""))
        };
        render();
        Model.saveConfig(db, cid, next, { uid: context.uid, name: context.name }).then(function () {
          toast(okMsg || "已儲存設定");
        }).catch(function (e) {
          state.config = prev;
          render();
          toast("儲存失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
        });
      };

      const cfgAddItem = function (key, rawValue) {
        const v = String(rawValue == null ? "" : rawValue).trim();
        if (!v) { toast("請輸入名稱", true); return; }
        const list = cfgList(key).slice();
        if (list.indexOf(v) !== -1) { toast("「" + v + "」已存在", true); return; }
        list.push(v);
        const next = currentConfig();
        next[key] = list;
        saveConfig(next, "已新增「" + v + "」");
      };

      const cfgRemoveAt = function (key, idx) {
        const list = cfgList(key).slice();
        if (idx < 0 || idx >= list.length) return;
        const v = list[idx];
        confirmDialog({
          title: "確認移除",
          message: "確定要從名單移除「" + v + "」嗎？既有紀錄不會被刪除，但表單將不再提供此選項。",
          okText: "確認移除"
        }).then(function (ok) {
          if (!ok) return;
          list.splice(idx, 1);
          const next = currentConfig();
          next[key] = list;
          saveConfig(next, "已移除「" + v + "」");
        });
      };

      const cfgMove = function (key, idx, dir) {
        const list = cfgList(key).slice();
        const target = idx + dir;
        if (idx < 0 || idx >= list.length || target < 0 || target >= list.length) return;
        const tmp = list[idx];
        list[idx] = list[target];
        list[target] = tmp;
        const next = currentConfig();
        next[key] = list;
        saveConfig(next, "已調整順序");
      };

      const cfgRename = function (key, idx) {
        const list = cfgList(key).slice();
        const cur = list[idx];
        if (cur == null) return;
        const m = openModal({
          title: "重新命名對象",
          width: "min(88vw, 440px)",
          bodyHtml:
            '<div style="display:grid;gap:10px;">' +
            field("對象名稱", '<input id="fin_cfg_rename" value="' + esc(cur) + '" style="' + inputStyle + '"/>') +
            '<div class="fin-hint">既有紀錄的對象名稱不會被同步修改。</div>' +
            '<div id="fin_cfg_rename_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_cfg_rename_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_cfg_rename_ok">確定</button>'
        });
        if (!m.modal) return;
        const input = m.modal.querySelector("#fin_cfg_rename");
        const errEl = m.modal.querySelector("#fin_cfg_rename_err");
        const cancelBtn = m.modal.querySelector("#fin_cfg_rename_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };
        const okBtn = m.modal.querySelector("#fin_cfg_rename_ok");
        if (okBtn) okBtn.onclick = function () {
          const v = String((input || {}).value || "").trim();
          const fail = function (msg) {
            if (!errEl) return;
            errEl.style.display = "block";
            errEl.textContent = msg;
          };
          if (!v) { fail("請輸入類別名稱"); return; }
          if (v === cur) { m.close(); return; }
          if (list.indexOf(v) !== -1) { fail("「" + v + "」已存在"); return; }
          list[idx] = v;
          const next = currentConfig();
          next[key] = list;
          m.close();
          saveConfig(next, "已更新為「" + v + "」");
        };
      };

      const refreshList = function (kind) {
        if (kind === "bank") {
          if (state.activeBookId) {
            const t = container.querySelector("#fin_list_bank");
            if (t) t.innerHTML = renderBookRecordsTable(bookRecords(state.activeBookId));
          } else {
            const t = container.querySelector("#fin_list_books");
            if (t) t.innerHTML = renderBookTable(filterBookList(), bookAgg(String((state.filters.bank || {}).month || "")));
          }
          return;
        }
        if (kind === "unpaid") {
          const res = unpaidData();
          const statsEl = container.querySelector("#fin_unpaid_stats");
          if (statsEl) statsEl.innerHTML = unpaidStatsHtml(res);
          const listEl = container.querySelector("#fin_list_unpaid");
          if (listEl) listEl.innerHTML = unpaidTableHtml(res);
          return;
        }
        const target = container.querySelector("#fin_list_" + kind);
        if (!target) return;
        target.innerHTML = renderTxTable(kind, filterTx(kind));
        bindTxChecks(kind);
      };

      /* ---------------- 單號自動生成 ---------------- */

      const KIND_CODE = { income: "IN", expense: "EX" };

      /**
       * 產生單號：{類型代號}{YYYYMMDD}-{3碼流水}，例如 IN20261120-001。
       * excludeId：編輯既有明細時排除自身；reserved：批次匯入時已配發的號碼（避免重複）。
       */
      const nextReceiptNo = function (kind, dateStr, excludeId, reserved) {
        const code = KIND_CODE[kind] || "TX";
        const ds = (String(dateStr || "").replace(/[^0-9]/g, "") || todayStr().replace(/-/g, "")) || "00000000";
        const prefix = code + ds + "-";
        const seqOf = function (rn) {
          const s = String(rn || "");
          if (s.indexOf(prefix) !== 0) return 0;
          const n = parseInt(s.slice(prefix.length), 10);
          return Number.isFinite(n) ? n : 0;
        };
        let max = 0;
        state.tx.forEach(function (t) {
          if (excludeId && String(t.id) === String(excludeId)) return;
          const k = t.kind === "expense" ? "expense" : "income";
          if (k !== kind) return;
          const n = seqOf(t.receiptNo);
          if (n > max) max = n;
        });
        if (reserved) {
          reserved.forEach(function (rn) {
            const n = seqOf(rn);
            if (n > max) max = n;
          });
        }
        return prefix + String(max + 1).padStart(3, "0");
      };

      /* ---------------- 新增 / 編輯 ---------------- */

      const openTxModal = function (kind, row) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const isEdit = Boolean(row);
        const meta = KIND[kind];
        const cats = cfgList(CATEGORY_KEYS[kind] || "incomeCategories");
        const targets = kind === "income" ? incomeTargetOptions() : cfgList(TARGET_KEYS[kind] || "expenseTargets");
        const cur = row || {
          date: todayStr(), category: cats[0] || "", amount: "", target: "", method: "", months: [], receiptNo: "", note: "",
          discount: 0, discountCategory: DEFAULT_DISCOUNT_CATEGORY
        };
        const bookOpts = state.books.filter(function (bk) { return String(bk.name || "").trim(); });
        const curBookId = row ? txBookId(row) : "";
        const legacyMethod = (row && !curBookId) ? String(row.method || "").trim() : "";
        const methodSelect =
          '<option value="">未指定</option>' +
          (legacyMethod ? '<option value="__legacy__" selected>' + esc(legacyMethod) + "（舊資料）</option>" : "") +
          (bookOpts.length
            ? bookOpts.map(function (bk) {
                return '<option value="' + esc(bk.id) + '"' + (curBookId === bk.id ? " selected" : "") + ">" +
                  esc(bk.name) + (bk.type ? "（" + esc(bk.type) + "）" : "") + "</option>";
              }).join("")
            : (legacyMethod ? "" : '<option value="" disabled>（尚未建立帳本，請先至「銀行明細」新增帳本）</option>'));
        const m = openModal({
          title: (isEdit ? "編輯" : "新增") + meta.label + "明細",
          width: "min(92vw, 560px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("日期 *", '<input type="date" id="fin_tx_date" value="' + esc(cur.date) + '" style="' + inputStyle + '"/>') +
            field("類別 *", '<input id="fin_tx_cat" list="fin_cat_list" value="' + esc(cur.category) + '" style="' + inputStyle + '"/>' +
              '<datalist id="fin_cat_list">' + cats.map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join("") + "</datalist>") +
            "</div>" +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("金額 *", '<input type="number" min="0" step="1" id="fin_tx_amount" value="' + esc(isEdit ? cur.amount : "") + '" style="' + inputStyle + '"/>') +
            field("收款方式（帳本）", '<select id="fin_tx_method" style="' + inputStyle + '">' +
              methodSelect +
              "</select>") +
            "</div>" +
            (kind === "income" ? (function () {
              const expCats = cfgList("expenseCategories");
              const curDiscCat = String(cur.discountCategory || DEFAULT_DISCOUNT_CATEGORY).trim() || DEFAULT_DISCOUNT_CATEGORY;
              const catOpts = expCats.map(function (c) {
                return '<option value="' + esc(c) + '"' + (curDiscCat === c ? " selected" : "") + ">" + esc(c) + "</option>";
              }).join("");
              return '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
                field("折扣金額", '<input type="number" min="0" step="1" id="fin_tx_discount" value="' + esc(isEdit ? (cur.discount || 0) : "") + '" placeholder="例如：超商手續費 15" style="' + inputStyle + '"/>') +
                field("折扣類別", '<select id="fin_tx_disc_cat" style="' + inputStyle + '">' + catOpts + "</select>") +
                "</div>" +
                '<div class="fin-hint">若填入折扣金額，系統將自動新增一筆對應類別的支出明細（例如「超商手續費」）。</div>';
            })() : "") +
            (function () {
              const tu = targetUnitNameOf(cur.target);
              const unitList = [];
              const nameList = [];
              targets.forEach(function (v) {
                const p = targetUnitNameOf(v);
                if (p.unit && unitList.indexOf(p.unit) === -1) unitList.push(p.unit);
                if (p.name && nameList.indexOf(p.name) === -1) nameList.push(p.name);
              });
              return '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
                field("戶號", '<input id="fin_tx_unit" list="fin_unit_list" value="' + esc(tu.unit) + '" style="' + inputStyle + '" placeholder="' +
                  (kind === "income" ? "例如：A-12-3" : "選填") + '"/>' +
                  '<datalist id="fin_unit_list">' + unitList.map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join("") + "</datalist>") +
                field("姓名", '<input id="fin_tx_name" list="fin_name_list" value="' + esc(tu.name) + '" style="' + inputStyle + '" placeholder="' +
                  (kind === "income" ? "例如：王先生" : "例如：大大清潔公司") + '"/>' +
                  '<datalist id="fin_name_list">' + nameList.map(function (v) { return '<option value="' + esc(v) + '"></option>'; }).join("") + "</datalist>") +
                "</div>";
            })() +
            '<div class="field" style="gap:6px;margin:0;">' +
            '<label style="font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;">沖銷月份（可單選或複選）</label>' +
            '<div style="display:flex;gap:8px;align-items:center;">' +
            '<input type="month" id="fin_tx_month_pick" style="' + inputStyle + '"/>' +
            '<button class="btn btn-sm" type="button" id="fin_tx_month_add" style="white-space:nowrap;">加入</button>' +
            "</div>" +
            '<div class="fin-chips" id="fin_tx_month_chips"></div>' +
            "</div>" +
            field("單據編號（系統自動產生）", '<input id="fin_tx_receipt" value="' + esc(isEdit && cur.receiptNo ? cur.receiptNo : nextReceiptNo(kind, cur.date, isEdit ? row.id : "")) + '" readonly style="' + inputStyle + 'background:#f3f4f6;color:#6b7280;"/>') +
            '<div class="field" style="gap:6px;margin:0;">' +
            '<label style="font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;">單據附件（照片，自動壓縮後存入資料庫）</label>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
            '<button class="btn btn-sm" type="button" id="fin_tx_img_pick">上傳圖片</button>' +
            '<button class="btn btn-sm" type="button" id="fin_tx_img_cam">拍照</button>' +
            '<button class="btn btn-sm btn-danger" type="button" id="fin_tx_img_del">移除附件</button>' +
            "</div>" +
            '<input type="file" id="fin_tx_img_file" accept="image/*" style="display:none;"/>' +
            '<input type="file" id="fin_tx_img_file_cam" accept="image/*" capture="environment" style="display:none;"/>' +
            '<div id="fin_tx_img_prev"></div>' +
            '<div class="fin-hint" id="fin_tx_img_msg"></div>' +
            "</div>" +
            field("備註", '<textarea id="fin_tx_note" rows="3" style="' + inputStyle + 'resize:vertical;">' + esc(cur.note) + "</textarea>") +
            '<div id="fin_tx_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_tx_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_tx_save">' + (isEdit ? "儲存" : "建立") + "</button>"
        });
        if (!m.modal) return;
        const errEl = m.modal.querySelector("#fin_tx_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const cancelBtn = m.modal.querySelector("#fin_tx_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };

        /* 新增時：單號隨日期自動更新 */
        const dateInput = m.modal.querySelector("#fin_tx_date");
        const receiptInput = m.modal.querySelector("#fin_tx_receipt");
        if (!isEdit && dateInput && receiptInput) {
          dateInput.onchange = function () {
            receiptInput.value = nextReceiptNo(kind, String(dateInput.value || "").trim(), "");
          };
        }

        /* 對象：輸入戶號自動帶入住戶姓名（僅在姓名為空時） */
        const unitInput = m.modal.querySelector("#fin_tx_unit");
        const nameInput = m.modal.querySelector("#fin_tx_name");
        if (unitInput && nameInput) {
          unitInput.addEventListener("change", function () {
            const u = String(unitInput.value || "").trim();
            if (!u || String(nameInput.value || "").trim()) return;
            const nm = residentNameOf(u);
            if (nm) nameInput.value = nm;
          });
        }

        /* 沖銷月份：可單選或複選 */
        const months = Array.isArray(cur.months) ? cur.months.slice() : [];
        const chipsEl = m.modal.querySelector("#fin_tx_month_chips");
        const renderMonthChips = function () {
          if (!chipsEl) return;
          if (!months.length) {
            chipsEl.innerHTML = '<span style="color:#9ca3af;font-size:calc(12px * var(--fs, 1));font-weight:800;">尚未選擇</span>';
            return;
          }
          chipsEl.innerHTML = months.map(function (mm, i) {
            return '<span class="fin-chip">' + esc(mm) + '<button type="button" class="fin-chip-x" data-fin-month-x="' + i + '">×</button></span>';
          }).join("");
          chipsEl.querySelectorAll("[data-fin-month-x]").forEach(function (btn) {
            btn.onclick = function () {
              months.splice(Number(btn.getAttribute("data-fin-month-x")), 1);
              renderMonthChips();
            };
          });
        };
        const monthAddBtn = m.modal.querySelector("#fin_tx_month_add");
        if (monthAddBtn) monthAddBtn.onclick = function () {
          const inp = m.modal.querySelector("#fin_tx_month_pick");
          const v = String((inp || {}).value || "").trim();
          if (!v) { showErr("請先選擇要沖銷的月份"); return; }
          if (months.indexOf(v) === -1) months.push(v);
          months.sort();
          if (inp) inp.value = "";
          showErr("");
          renderMonthChips();
        };
        renderMonthChips();

        /* 單據附件：上傳／拍照（壓縮為 Base64 後存入 Firestore） */
        let receiptImg = String(cur.receiptImg || "");
        const imgPrev = m.modal.querySelector("#fin_tx_img_prev");
        const imgMsg = m.modal.querySelector("#fin_tx_img_msg");
        const imgDelBtn = m.modal.querySelector("#fin_tx_img_del");
        const imgFile = m.modal.querySelector("#fin_tx_img_file");
        const imgCamFile = m.modal.querySelector("#fin_tx_img_file_cam");
        const refreshImg = function () {
          if (imgPrev) {
            imgPrev.innerHTML = receiptImg
              ? '<img src="' + esc(receiptImg) + '" alt="單據附件" style="max-width:100%;max-height:180px;border-radius:12px;border:1px solid rgba(17,24,39,.12);"/>'
              : "";
          }
          if (imgDelBtn) imgDelBtn.style.display = receiptImg ? "" : "none";
        };
        const takeImage = function (file) {
          if (!file) return;
          if (imgMsg) imgMsg.textContent = "圖片壓縮中…";
          compressImageFile(file, 1024, 0.72).then(function (dataUrl) {
            receiptImg = dataUrl;
            refreshImg();
            if (imgMsg) imgMsg.textContent = "已附加單據照片（約 " + Math.round(String(dataUrl).length / 1024) + " KB）";
          }).catch(function (e) {
            if (imgMsg) imgMsg.textContent = "";
            showErr("圖片處理失敗：" + (e && e.message ? e.message : "請換一張圖片"));
          });
        };
        const imgPickBtn = m.modal.querySelector("#fin_tx_img_pick");
        if (imgPickBtn) imgPickBtn.onclick = function () { if (imgFile) imgFile.click(); };
        const imgCamBtn = m.modal.querySelector("#fin_tx_img_cam");
        if (imgCamBtn) imgCamBtn.onclick = function () { if (imgCamFile) imgCamFile.click(); };
        [imgFile, imgCamFile].forEach(function (inp) {
          if (!inp) return;
          inp.addEventListener("change", function () {
            takeImage(inp.files && inp.files[0]);
            inp.value = "";
          });
        });
        if (imgDelBtn) imgDelBtn.onclick = function () {
          receiptImg = "";
          refreshImg();
          if (imgMsg) imgMsg.textContent = "";
        };
        refreshImg();

        const saveBtn = m.modal.querySelector("#fin_tx_save");
        if (saveBtn) saveBtn.onclick = function () {
          const date = String((m.modal.querySelector("#fin_tx_date") || {}).value || "").trim();
          const category = String((m.modal.querySelector("#fin_tx_cat") || {}).value || "").trim();
          const amountRaw = String((m.modal.querySelector("#fin_tx_amount") || {}).value || "").trim();
          const amount = toNum(amountRaw, NaN);
          if (!date) { showErr("請填寫日期"); return; }
          if (!category) { showErr("請填寫類別"); return; }
          if (!amountRaw || !Number.isFinite(amount) || amount < 0) { showErr("請填寫有效的金額（≥ 0）"); return; }
          const selMethod = String((m.modal.querySelector("#fin_tx_method") || {}).value || "").trim();
          let bookId = "";
          let method = "";
          if (selMethod === "__legacy__") {
            method = legacyMethod;
          } else if (selMethod) {
            const bk = state.books.find(function (x) { return x.id === selMethod; });
            bookId = selMethod;
            method = bk ? String(bk.name || "") : "";
          }
          /* 異動歷程：保留既有軌跡並附加本次動作（最多 30 筆） */
          const history = (Array.isArray(cur.history) ? cur.history : []).slice(-29);
          history.push({
            at: nowStamp(),
            by: String(context.name || ""),
            action: isEdit ? "update" : "create"
          });
          const payload = {
            id: isEdit ? row.id : "",
            kind: kind,
            date: date,
            category: category,
            amount: amount,
            target: [
              String((m.modal.querySelector("#fin_tx_unit") || {}).value || "").trim(),
              String((m.modal.querySelector("#fin_tx_name") || {}).value || "").trim()
            ].filter(Boolean).join(" "),
            method: method,
            bookId: bookId,
            months: months.slice(),
            receiptNo: String((m.modal.querySelector("#fin_tx_receipt") || {}).value || "").trim() || nextReceiptNo(kind, date, isEdit ? row.id : ""),
            receiptImg: receiptImg,
            note: String((m.modal.querySelector("#fin_tx_note") || {}).value || "").trim(),
            history: history
          };
          /* 收入折扣：取得折扣金額與對應的支出類別 */
          let discount = 0;
          let discountCategory = DEFAULT_DISCOUNT_CATEGORY;
          if (kind === "income") {
            const discRaw = String((m.modal.querySelector("#fin_tx_discount") || {}).value || "").trim();
            discount = toNum(discRaw, 0);
            discountCategory = String((m.modal.querySelector("#fin_tx_disc_cat") || {}).value || "").trim() || DEFAULT_DISCOUNT_CATEGORY;
            payload.discount = discount;
            payload.discountCategory = discountCategory;
          }
          saveBtn.disabled = true;
          saveBtn.textContent = "儲存中…";
          Model.saveTx(db, cid, payload, { uid: context.uid, name: context.name }).then(function (incomeId) {
            /* 若為收入且有折扣金額，自動新增／更新對應的支出明細 */
            if (kind === "income") {
              const linked = state.tx.find(function (t) {
                return t.kind === "expense" && String(t.linkedTxId || "") === String(incomeId || "");
              });
              if (discount > 0) {
                const expPayload = {
                  id: linked ? linked.id : "",
                  kind: "expense",
                  date: date,
                  category: discountCategory,
                  amount: discount,
                  target: String(payload.target || ""),
                  method: method,
                  bookId: bookId,
                  months: months.slice(),
                  receiptNo: linked && linked.receiptNo ? linked.receiptNo : nextReceiptNo("expense", date),
                  receiptImg: "",
                  note: "自動產生：對應收入單號 " + (payload.receiptNo || incomeId) + " 之折扣",
                  linkedTxId: String(incomeId || ""),
                  history: [{ at: nowStamp(), by: String(context.name || ""), action: linked ? "update" : "create" }]
                };
                return Model.saveTx(db, cid, expPayload, { uid: context.uid, name: context.name });
              } else if (linked) {
                return Model.removeTx(db, cid, linked.id);
              }
            }
          }).then(function () {
            m.close();
            toast(isEdit ? "已更新" : "已新增" + (kind === "income" && discount > 0 ? "（含自動產生的折扣支出）" : ""));
          }).catch(function (e) {
            saveBtn.disabled = false;
            saveBtn.textContent = isEdit ? "儲存" : "建立";
            showErr("儲存失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      /** 新增 / 編輯帳本 */
      const openBookModal = function (row) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const isEdit = Boolean(row);
        const types = cfgList("bookTypes");
        const cur = row || { name: "", type: types[0] || "", openingBalance: "", openingDate: "", accountNo: "", note: "" };
        const typeOptions = types.slice();
        if (cur.type && typeOptions.indexOf(cur.type) === -1) typeOptions.push(cur.type);
        const nextOrder = state.books.reduce(function (a, bk) { return Math.max(a, toNum(bk.order, 0)); }, -1) + 1;
        const m = openModal({
          title: (isEdit ? "編輯" : "新增") + "帳本",
          width: "min(92vw, 560px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("帳本名稱 *", '<input id="fin_book_name" value="' + esc(cur.name) + '" style="' + inputStyle + '" placeholder="例如：管理費專戶"/>') +
            field("類型 *", '<select id="fin_book_type" style="' + inputStyle + '">' +
              (typeOptions.length ? "" : '<option value="">請先至「設定」新增帳本類型</option>') +
              typeOptions.map(function (t) {
                return '<option value="' + esc(t) + '"' + (cur.type === t ? " selected" : "") + ">" + esc(t) + "</option>";
              }).join("") +
              "</select>") +
            "</div>" +
            field("期初日期", '<input type="date" id="fin_book_opening_date" value="' + esc(cur.openingDate || "") + '" style="' + inputStyle + '"/>') +
            field("期初餘額", '<input type="number" step="1" id="fin_book_opening" value="' + esc(isEdit ? cur.openingBalance : "") + '" style="' + inputStyle + '" placeholder="0"/>') +
            field("存摺號碼", '<input id="fin_book_account_no" value="' + esc(cur.accountNo || "") + '" style="' + inputStyle + '" placeholder="例如：1234-567-890123"/>') +
            field("備註", '<textarea id="fin_book_note" rows="3" style="' + inputStyle + 'resize:vertical;">' + esc(cur.note) + "</textarea>") +
            '<div class="fin-hint">目前餘額＝期初餘額＋存入－提出；期初餘額請填本帳本開始記錄前的餘額。</div>' +
            '<div id="fin_book_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_book_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_book_save">' + (isEdit ? "儲存" : "建立") + "</button>"
        });
        if (!m.modal) return;
        const errEl = m.modal.querySelector("#fin_book_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const cancelBtn = m.modal.querySelector("#fin_book_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };
        const saveBtn = m.modal.querySelector("#fin_book_save");
        if (saveBtn) saveBtn.onclick = function () {
          const name = String((m.modal.querySelector("#fin_book_name") || {}).value || "").trim();
          const type = String((m.modal.querySelector("#fin_book_type") || {}).value || "").trim();
          if (!name) { showErr("請填寫帳本名稱"); return; }
          const payload = {
            id: isEdit ? row.id : "",
            name: name,
            type: type,
            openingBalance: toNum((m.modal.querySelector("#fin_book_opening") || {}).value, 0),
            openingDate: String((m.modal.querySelector("#fin_book_opening_date") || {}).value || "").trim(),
            accountNo: String((m.modal.querySelector("#fin_book_account_no") || {}).value || "").trim(),
            note: String((m.modal.querySelector("#fin_book_note") || {}).value || "").trim(),
            order: isEdit ? toNum(row.order, 0) : nextOrder
          };
          saveBtn.disabled = true;
          saveBtn.textContent = "儲存中…";
          Model.saveBook(db, cid, payload, { uid: context.uid, name: context.name }).then(function () {
            m.close();
            toast(isEdit ? "已更新帳本" : "已新增帳本");
          }).catch(function (e) {
            saveBtn.disabled = false;
            saveBtn.textContent = isEdit ? "儲存" : "建立";
            showErr("儲存失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      const openBankModal = function (row) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const isEdit = Boolean(row);
        const book = state.books.find(function (bk) { return bk.id === (isEdit ? row.bookId : state.activeBookId); });
        if (!book) { toast("請先選擇帳本", true); return; }
        const cur = row || { date: todayStr(), summary: "", deposit: "", withdraw: "", note: "" };
        const m = openModal({
          title: (isEdit ? "編輯" : "新增") + "帳本紀錄",
          width: "min(92vw, 560px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint" style="font-weight:900;color:#111827;">' + esc(book.name || "未命名帳本") +
            '<span class="fin-tag" style="margin-left:8px;background:rgba(29,78,216,.12);color:#1d4ed8;">' + esc(book.type || "未分類") + "</span></div>" +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("日期 *", '<input type="date" id="fin_bk_date" value="' + esc(cur.date) + '" style="' + inputStyle + '"/>') +
            field("摘要", '<input id="fin_bk_summary" value="' + esc(cur.summary) + '" style="' + inputStyle + '" placeholder="例如：管理費入帳"/>') +
            "</div>" +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("存入", '<input type="number" min="0" step="1" id="fin_bk_deposit" value="' + esc(isEdit ? cur.deposit : "") + '" style="' + inputStyle + '"/>') +
            field("提出", '<input type="number" min="0" step="1" id="fin_bk_withdraw" value="' + esc(isEdit ? cur.withdraw : "") + '" style="' + inputStyle + '"/>') +
            "</div>" +
            field("備註", '<textarea id="fin_bk_note" rows="3" style="' + inputStyle + 'resize:vertical;">' + esc(cur.note) + "</textarea>") +
            '<div id="fin_bk_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_bk_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_bk_save">' + (isEdit ? "儲存" : "建立") + "</button>"
        });
        if (!m.modal) return;
        const errEl = m.modal.querySelector("#fin_bk_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const cancelBtn = m.modal.querySelector("#fin_bk_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };
        const saveBtn = m.modal.querySelector("#fin_bk_save");
        if (saveBtn) saveBtn.onclick = function () {
          const date = String((m.modal.querySelector("#fin_bk_date") || {}).value || "").trim();
          const deposit = toNum((m.modal.querySelector("#fin_bk_deposit") || {}).value, 0);
          const withdraw = toNum((m.modal.querySelector("#fin_bk_withdraw") || {}).value, 0);
          if (!date) { showErr("請填寫日期"); return; }
          if (deposit <= 0 && withdraw <= 0) { showErr("請至少填寫存入或提出金額"); return; }
          const payload = {
            id: isEdit ? row.id : "",
            bookId: book.id,
            bookName: book.name || "",
            date: date,
            summary: String((m.modal.querySelector("#fin_bk_summary") || {}).value || "").trim(),
            deposit: deposit,
            withdraw: withdraw,
            note: String((m.modal.querySelector("#fin_bk_note") || {}).value || "").trim()
          };
          saveBtn.disabled = true;
          saveBtn.textContent = "儲存中…";
          Model.saveBank(db, cid, payload, { uid: context.uid, name: context.name }).then(function () {
            m.close();
            toast(isEdit ? "已更新" : "已新增");
          }).catch(function (e) {
            saveBtn.disabled = false;
            saveBtn.textContent = isEdit ? "儲存" : "建立";
            showErr("儲存失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };
      };

      /* ---------------- 稽核與資料備份 ---------------- */

      /** 檢視單據附件（Base64 大圖） */
      const openShotModal = function (id) {
        const row = state.tx.find(function (t) { return t.id === id; });
        if (!row) return;
        if (!row.receiptImg) { toast("此筆紀錄沒有單據附件", true); return; }
        const m = openModal({
          title: "單據附件",
          width: "min(94vw, 760px)",
          bodyHtml:
            '<div style="display:grid;gap:10px;justify-items:center;">' +
            '<img src="' + esc(row.receiptImg) + '" alt="單據附件" style="max-width:100%;max-height:62vh;border-radius:12px;border:1px solid rgba(17,24,39,.12);"/>' +
            '<div class="fin-hint">' + esc(row.date + "｜" + (row.category || "未分類") + "｜NT$ " + fmtMoney(row.amount) +
              (row.receiptNo ? "｜單據編號 " + row.receiptNo : "")) + "</div>" +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_shot_close">關閉</button>' +
            '<button class="btn" type="button" id="fin_shot_dl">下載圖片</button>'
        });
        const closeBtn = m.modal && m.modal.querySelector("#fin_shot_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
        const dlBtn = m.modal && m.modal.querySelector("#fin_shot_dl");
        if (dlBtn) dlBtn.onclick = function () {
          Export.downloadDataUrl(row.receiptImg, sanitizeFilename(cName) + "_單據_" + sanitize(row.date + "_" + (row.category || "未分類")) + ".jpg");
        };
      };

      /** 操作軌跡：建立者／最後修改者與異動歷程 */
      const openTxLogModal = function (id) {
        const row = state.tx.find(function (t) { return t.id === id; });
        if (!row) return;
        const actionLabel = { create: "建立", update: "修改", delete: "刪除" };
        /* 既有資料未記錄人員時，顯示目前登入者姓名，避免欄位顯示「—」 */
        const meName = String(context.name || "").trim() || "—";
        const hist = Array.isArray(row.history) ? row.history.slice().reverse() : [];
        const m = openModal({
          title: "操作軌跡",
          width: "min(94vw, 620px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">' + esc(row.date + "｜" + (row.category || "未分類") + "｜NT$ " + fmtMoney(row.amount) +
              "（" + esc((KIND[row.kind] || {}).label || "") + "）") + "</div>" +
            '<div class="fin-stat-grid">' +
            statCard("建立人員", row.createdBy || meName, "#374151") +
            statCard("建立時間", row.createdAt || "—", "#374151") +
            statCard("最後修改人", row.updatedBy || meName, "#1d4ed8") +
            statCard("最後修改時間", row.updatedAt || "—", "#1d4ed8") +
            "</div>" +
            "<h3 style=\"margin:2px 0 0;font-size:calc(14px * var(--fs, 1));\">異動歷程（新→舊）</h3>" +
            '<div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>動作</th><th>人員</th><th>時間</th></tr></thead>' +
            "<tbody>" + (hist.length
              ? hist.map(function (h) {
                  return "<tr><td>" + esc(actionLabel[h.action] || h.action || "—") + "</td><td>" +
                    esc(h.by || meName) + "</td><td>" + esc(h.at || "—") + "</td></tr>";
                }).join("")
              : '<tr><td colspan="3" class="fin-empty">此筆紀錄尚無異動歷程（既有資料未記錄）</td></tr>') +
            "</tbody></table></div>" +
            "</div>",
          footerHtml: '<button class="btn btn-ghost" type="button" id="fin_log_close">關閉</button>'
        });
        const closeBtn = m.modal && m.modal.querySelector("#fin_log_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
      };

      /** 稽核紀錄（刪除等留痕動作） */
      const openAuditModal = function () {
        const list = state.audits || [];
        const actionLabel = { delete: "刪除紀錄" };
        const m = openModal({
          title: "稽核紀錄",
          width: "min(96vw, 820px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">刪除等需留痕的財務動作會自動記錄於此，供內部控制與事後查核使用。</div>' +
            '<div class="fin-table-wrap" style="max-height:56vh;overflow:auto;"><table class="fin-table"><thead><tr>' +
            "<th>動作</th><th>內容</th><th>原因</th><th>人員</th><th>時間</th></tr></thead>" +
            "<tbody>" + (list.length
              ? list.map(function (a) {
                  return "<tr><td>" + esc(actionLabel[a.action] || a.action || "—") + "</td><td>" +
                    esc(a.summary || "—") + "</td><td>" + esc(a.reason || "—") + "</td><td>" +
                    esc(a.by || "—") + "</td><td>" + esc(a.at || "—") + "</td></tr>";
                }).join("")
              : '<tr><td colspan="5" class="fin-empty">尚無稽核紀錄</td></tr>') +
            "</tbody></table></div>" +
            "</div>",
          footerHtml: '<button class="btn btn-ghost" type="button" id="fin_audit_close">關閉</button>'
        });
        const closeBtn = m.modal && m.modal.querySelector("#fin_audit_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
      };

      /** 資料匯出備份：整年度完整備份（Excel 多工作表／JSON 原始資料） */
      const openBackupModal = function () {
        const years = {};
        state.tx.forEach(function (t) { const y = String(t.date || "").slice(0, 4); if (y) years[y] = true; });
        state.bank.forEach(function (b) { const y = String(b.date || "").slice(0, 4); if (y) years[y] = true; });
        Object.keys(state.budgets || {}).forEach(function (y) { if (y) years[y] = true; });
        const list = Object.keys(years).sort().reverse();
        if (!list.length) list.push(String(new Date().getFullYear()));
        const backupOpts = function () {
          const sel = m.modal && m.modal.querySelector("#fin_bk_year");
          const year = String((sel || {}).value || list[0]).trim();
          return {
            communityName: cName,
            year: year,
            txList: state.tx,
            bankList: state.bank,
            books: state.books,
            fees: state.fees,
            feeExtras: state.feeExtras,
            budgets: Object.keys(state.budgets || {}).map(function (y) {
              return { year: y, items: state.budgets[y] || [] };
            }),
            notices: state.notices,
            audits: state.audits,
            config: currentConfig()
          };
        };
        const m = openModal({
          title: "資料匯出備份",
          width: "min(94vw, 560px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">將所選年度的財務資料完整備份留存：帳本、收支明細、管理費設定、年度預算、催收通知、稽核紀錄與參數設定。</div>' +
            field("備份年度", '<select id="fin_bk_year" style="' + inputStyle + '">' +
              list.map(function (y) { return '<option value="' + esc(y) + '">' + esc(y) + " 年</option>"; }).join("") +
              "</select>") +
            '<div class="fin-hint">Excel 備份分為多個工作表，方便以試算表檢視；JSON 備份保留完整欄位（含單據附件），建議長期留存。</div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_bk_close">關閉</button>' +
            '<button class="btn" type="button" id="fin_bk_json">匯出 JSON 備份</button>' +
            '<button class="btn btn-primary" type="button" id="fin_bk_xlsx">匯出 Excel 備份</button>'
        });
        const closeBtn = m.modal && m.modal.querySelector("#fin_bk_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
        const xlsxBtn = m.modal && m.modal.querySelector("#fin_bk_xlsx");
        if (xlsxBtn) xlsxBtn.onclick = function () { if (Export.backupToExcel(backupOpts())) toast("已匯出 Excel 備份"); };
        const jsonBtn = m.modal && m.modal.querySelector("#fin_bk_json");
        if (jsonBtn) jsonBtn.onclick = function () { if (Export.backupToJson(backupOpts())) toast("已匯出 JSON 備份"); };
      };

      /** 刪除需二次授權：必填刪除原因後才可執行，並留下稽核紀錄 */
      const askDeleteReason = function (rows) {
        const list = Array.isArray(rows) ? rows : [rows];
        const headText = list.length === 1
          ? "即將刪除「" + esc((KIND[list[0].kind] || {}).label || "") + "｜" + esc(list[0].category || "未分類") + "｜NT$ " +
            fmtMoney(list[0].amount) + "（" + esc(list[0].date) + "）」。此操作無法復原。"
          : "即將刪除已勾選的 " + list.length + " 筆資料。此操作無法復原。";
        return new Promise(function (resolve) {
          const m = openModal({
            title: list.length === 1 ? "刪除確認（需填寫原因）" : "批次刪除確認（需填寫原因）",
            width: "min(92vw, 520px)",
            bodyHtml:
              '<div style="display:grid;gap:12px;">' +
              '<div style="padding:12px 14px;border-radius:14px;background:rgba(220,38,38,.08);border:1.5px solid rgba(220,38,38,.22);color:#991b1b;font-weight:800;font-size:calc(13px * var(--fs, 1));line-height:1.7;">' +
              headText +
              "</div>" +
              field("刪除原因 *", '<textarea id="fin_del_reason" rows="3" placeholder="例如：重複登錄、金額誤 key、附件錯誤…" style="' +
                inputStyle + 'resize:vertical;"></textarea>') +
              '<div class="fin-hint">為避免誤刪與舞弊風險，請簡述刪除原因（至少 2 個字），紀錄與原資料將保存於「稽核紀錄」。</div>' +
              '<div id="fin_del_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
              "</div>",
            footerHtml:
              '<button class="btn btn-ghost" type="button" id="fin_del_cancel">取消</button>' +
              '<button class="btn btn-danger" type="button" id="fin_del_ok">確認刪除</button>'
          });
          const errEl = m.modal && m.modal.querySelector("#fin_del_err");
          const showErr = function (msg) {
            if (!errEl) return;
            errEl.style.display = msg ? "block" : "none";
            errEl.textContent = msg || "";
          };
          let done = false;
          const finish = function (v) {
            if (done) return;
            done = true;
            m.close();
            resolve(v);
          };
          const cancelBtn = m.modal && m.modal.querySelector("#fin_del_cancel");
          if (cancelBtn) cancelBtn.onclick = function () { finish(""); };
          const okBtn = m.modal && m.modal.querySelector("#fin_del_ok");
          if (okBtn) okBtn.onclick = function () {
            const reason = String((m.modal.querySelector("#fin_del_reason") || {}).value || "").trim();
            if (reason.length < 2) { showErr("請填寫刪除原因（至少 2 個字）"); return; }
            finish(reason);
          };
        });
      };

      const txSnapshot = function (row) {
        return {
          id: row.id,
          kind: row.kind,
          date: row.date,
          category: row.category,
          amount: row.amount,
          target: row.target,
          method: row.method,
          months: row.months,
          receiptNo: row.receiptNo,
          note: row.note
        };
      };

      const txAuditSummary = function (row) {
        return (KIND[row.kind] || {}).label + "｜" + (row.category || "未分類") + "｜NT$ " +
          fmtMoney(row.amount) + "（" + row.date + "）";
      };

      /** 收入若含折扣，會自動產生一筆對應支出；刪除時需一併帶走 */
      const linkedExpenseOf = function (id) {
        return state.tx.find(function (t) {
          return t.kind === "expense" && String(t.linkedTxId || "") === String(id);
        });
      };

      const removeTx = function (id) {
        if (!canDelete) { toast("您沒有刪除權限", true); return; }
        const row = state.tx.find(function (t) { return t.id === id; });
        if (!row) return;
        askDeleteReason(row).then(function (reason) {
          if (!reason) return;
          const snapshot = txSnapshot(row);
          Model.removeTx(db, cid, id).then(function () {
            /* 若刪除的是收入，一併刪除由折扣自動產生的對應支出 */
            if (row.kind === "income") {
              const linked = linkedExpenseOf(id);
              if (linked) return Model.removeTx(db, cid, linked.id);
            }
          }).then(function () {
            toast("已刪除，並留下稽核紀錄");
            return Model.saveAudit(db, cid, {
              action: "delete",
              summary: txAuditSummary(row),
              reason: reason,
              detail: snapshot
            }, { uid: context.uid, name: context.name });
          }).catch(function (e) {
            toast("刪除失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
          });
        });
      };

      /** 批次刪除：依勾選的 id 清單，一次填寫原因後刪除，並留下各自稽核紀錄 */
      const removeSelectedTx = function (kind) {
        if (!canDelete) { toast("您沒有刪除權限", true); return; }
        const listEl = container.querySelector("#fin_list_" + kind);
        const ids = listEl
          ? Array.prototype.map.call(listEl.querySelectorAll("[data-fin-check]:checked"), function (x) {
              return x.getAttribute("data-fin-check");
            })
          : [];
        const rows = ids.map(function (id) {
          return state.tx.find(function (t) { return t.id === id; });
        }).filter(Boolean);
        if (!rows.length) { toast("請先勾選要刪除的資料", true); return; }
        askDeleteReason(rows).then(function (reason) {
          if (!reason) return;
          /* 收入連動的折扣支出也需一併刪除，先組出完整（去重）清單 */
          const allIds = [];
          rows.forEach(function (r) {
            allIds.push(r.id);
            if (r.kind === "income") {
              const linked = linkedExpenseOf(r.id);
              if (linked) allIds.push(linked.id);
            }
          });
          const uniq = allIds.filter(function (v, i) { return allIds.indexOf(v) === i; });
          Promise.all(uniq.map(function (id) { return Model.removeTx(db, cid, id); }))
            .then(function () {
              return Promise.all(rows.map(function (r) {
                return Model.saveAudit(db, cid, {
                  action: "delete",
                  summary: txAuditSummary(r),
                  reason: reason,
                  detail: txSnapshot(r)
                }, { uid: context.uid, name: context.name });
              }));
            })
            .then(function () {
              toast("已刪除 " + rows.length + " 筆，並留下稽核紀錄");
            })
            .catch(function (e) {
              toast("批次刪除失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
            });
        });
      };

      /** 同步「全選」勾選狀態與工具列上的已選筆數 */
      const updateSelCount = function (kind) {
        const listEl = container.querySelector("#fin_list_" + kind);
        const cntEl = container.querySelector('[data-fin-sel-count="' + kind + '"]');
        if (!listEl) {
          if (cntEl) cntEl.textContent = "0";
          return;
        }
        const boxes = listEl.querySelectorAll("[data-fin-check]");
        const checked = listEl.querySelectorAll("[data-fin-check]:checked");
        if (cntEl) cntEl.textContent = String(checked.length);
        const isAll = boxes.length > 0 && checked.length === boxes.length;
        const isPartial = checked.length > 0 && checked.length < boxes.length;
        container.querySelectorAll('[data-fin-check-all="' + kind + '"]').forEach(function (all) {
          all.checked = isAll;
          all.indeterminate = isPartial;
        });
      };

      /** 綁定單筆勾選與全選控制（輸入關鍵字即時刷新清單後需再次呼叫） */
      const bindTxChecks = function (kind) {
        container.querySelectorAll('[data-fin-check-all="' + kind + '"]').forEach(function (cb) {
          cb.onchange = function () {
            const listEl = container.querySelector("#fin_list_" + kind);
            if (listEl) {
              listEl.querySelectorAll("[data-fin-check]").forEach(function (x) { x.checked = cb.checked; });
            }
            updateSelCount(kind);
          };
        });
        container.querySelectorAll('[data-fin-check-kind="' + kind + '"]').forEach(function (cb) {
          cb.onchange = function () { updateSelCount(kind); };
        });
        updateSelCount(kind);
      };

      const removeBank = function (id) {
        if (!canDelete) { toast("您沒有刪除權限", true); return; }
        const row = state.bank.find(function (b) { return b.id === id; });
        if (!row) return;
        confirmDialog({
          title: "確認刪除帳本紀錄",
          message: "確定要刪除「" + (row.date) + "｜" + (row.summary || "未填摘要") + "」這筆帳本紀錄嗎？此操作無法復原。",
          okText: "確認刪除"
        }).then(function (ok) {
          if (!ok) return;
          Model.removeBank(db, cid, id).then(function () {
            toast("已刪除");
          }).catch(function (e) {
            toast("刪除失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
          });
        });
      };

      const removeBookConfirm = function (id) {
        if (!canDelete) { toast("您沒有刪除權限", true); return; }
        const book = state.books.find(function (bk) { return bk.id === id; });
        if (!book) return;
        const used = state.bank.filter(function (r) { return r.bookId === id; }).length;
        confirmDialog({
          title: "確認刪除帳本",
          message: "確定要刪除帳本「" + (book.name || "未命名帳本") + "」嗎？" +
            (used ? "此帳本下仍有 " + used + " 筆紀錄，刪除帳本後這些紀錄將不再顯示。" : "此操作無法復原。"),
          okText: "確認刪除"
        }).then(function (ok) {
          if (!ok) return;
          Model.removeBook(db, cid, id).then(function () {
            if (state.activeBookId === id) state.activeBookId = "";
            toast("已刪除帳本");
            render();
          }).catch(function (e) {
            toast("刪除失敗：" + (e && e.message ? e.message : "請稍後再試"), true);
          });
        });
      };

      /* ---------------- 帳本對帳 ---------------- */

      /** 帳本對帳：輸入對帳單餘額，自動比對系統餘額與差額 */
      const openReconcileModal = function (book) {
        const rowsAll = bookAllRows(book.id);
        const opening = toNum(book.openingBalance, 0);

        const m = openModal({
          title: "帳本對帳：" + String(book.name || "未命名帳本"),
          width: "min(94vw, 820px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">輸入銀行對帳單上「截至對帳基準日」的餘額，系統會以帳本紀錄（含財報明細）計算系統餘額並比對差額。</div>' +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("對帳基準日", '<input type="date" id="fin_recon_date" max="' + esc(todayStr()) + '" value="' + esc(todayStr()) + '" style="' + inputStyle + '"/>') +
            field("對帳單餘額", '<input type="number" step="1" id="fin_recon_balance" style="' + inputStyle + '" placeholder="0"/>') +
            "</div>" +
            '<div id="fin_recon_result"></div>' +
            "</div>",
          footerHtml: '<button class="btn btn-ghost" type="button" id="fin_recon_close">關閉</button>'
        });
        if (!m.modal) return;

        const q = function (sel) { return m.modal.querySelector(sel); };
        const resultEl = q("#fin_recon_result");
        const dateInput = q("#fin_recon_date");
        const balInput = q("#fin_recon_balance");

        const paint = function () {
          if (!resultEl) return;
          const asOf = String((dateInput || {}).value || "").trim() || todayStr();
          const raw = String((balInput || {}).value || "").trim();
          const within = rowsAll.filter(function (r) { return String(r.date || "") <= asOf; });
          const after = rowsAll.filter(function (r) { return String(r.date || "") > asOf; });
          const sys = within.length ? toNum(within[0].balance, opening) : opening;
          const has = raw !== "" && Number.isFinite(toNum(raw, NaN));
          const statement = has ? toNum(raw, 0) : 0;
          const diff = has ? statement - sys : null;
          const diffColor = !has ? "#6b7280" : (Math.abs(diff) < 0.005 ? "#15803d" : "#b91c1c");

          const afterRows = after.slice(0, 60).map(function (r) {
            return "<tr>" +
              "<td>" + esc(r.date || "—") + "</td>" +
              "<td>" + esc(r.summary || "—") + "</td>" +
              '<td class="num" style="color:#15803d;">' + (toNum(r.deposit, 0) ? fmtMoney(r.deposit) : "—") + "</td>" +
              '<td class="num" style="color:#b91c1c;">' + (toNum(r.withdraw, 0) ? fmtMoney(r.withdraw) : "—") + "</td>" +
              "</tr>";
          }).join("");

          resultEl.innerHTML =
            '<div class="fin-stat-grid">' +
            statCard("系統累計餘額（至 " + asOf + "）", fmtMoney(sys), "#1d4ed8") +
            statCard("對帳單餘額", has ? fmtMoney(statement) : "—", "#374151") +
            statCard("差額", diff == null ? "—" : fmtMoney(diff), diffColor) +
            "</div>" +
            (diff == null
              ? '<div class="fin-hint">請輸入對帳單餘額以比對差額。</div>'
              : (Math.abs(diff) < 0.005
                ? '<div class="fin-hint" style="color:#15803d;font-weight:900;">帳目相符，系統餘額與對帳單一致。</div>'
                : '<div class="fin-hint" style="color:#b45309;font-weight:800;">差額 ' + fmtMoney(diff) +
                  '（對帳單 − 系統）。請確認是否有未登錄、重複登錄或日期不符的款項；下方列出基準日之後才登錄的紀錄供核對。</div>')) +
            (after.length
              ? "<h3 style=\"margin:6px 0 0;font-size:calc(14px * var(--fs, 1));\">基準日之後的已登錄紀錄（" + after.length + " 筆）</h3>" +
                '<div class="fin-table-wrap"><table class="fin-table"><thead><tr>' +
                "<th>日期</th><th>摘要</th><th>存入</th><th>提出</th></tr></thead><tbody>" +
                afterRows + "</tbody></table></div>"
              : "");
        };

        if (dateInput) dateInput.addEventListener("change", paint);
        if (balInput) balInput.addEventListener("input", paint);
        paint();

        const closeBtn = q("#fin_recon_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
      };

      /* ---------------- 批次匯入 ---------------- */

      /** 批次匯入財報明細：提供 Excel 範本、解析檔案並一次性寫入 */
      const openImportModal = function (defaultKind) {
        if (!canWrite) { toast("您沒有修改權限", true); return; }
        const onlyKind = defaultKind === "income" || defaultKind === "expense" ? defaultKind : "";
        let parsed = [];

        const pick = function (obj, keys) {
          for (let i = 0; i < keys.length; i++) {
            const v = obj[keys[i]];
            if (v != null && String(v).trim() !== "") return v;
          }
          return "";
        };
        const toYmd = function (v) {
          if (v instanceof Date) return ymd(v);
          const s = String(v == null ? "" : v).trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
          const t = s.replace(/[/.]/g, "-");
          const m1 = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
          if (m1) return m1[1] + "-" + pad2(m1[2]) + "-" + pad2(m1[3]);
          const m2 = t.match(/^(\d{4})-(\d{1,2})$/);
          if (m2) return m2[1] + "-" + pad2(m2[2]) + "-01";
          return "";
        };
        const parseMonths = function (v) {
          return String(v == null ? "" : v).split(/[、,，;；\s]+/).map(function (x) {
            const t = x.trim().replace(/[/.]/g, "-").replace(/^(\d{4})-(\d)$/, "$1-0$2");
            return t;
          }).filter(function (t) { return /^\d{4}-\d{2}$/.test(t); });
        };

        const normalize = function (raw, i) {
          const kindText = String(pick(raw, ["類型", "类型", "收支", "kind"])).trim();
          /* 若從收入／支出明細頁開啟，且檔案未填類型欄，則自動帶入該頁的類型 */
          let kind = onlyKind;
          if (!kind) {
            kind = /支|expense/i.test(kindText) ? "expense" : "income";
          }
          const date = toYmd(pick(raw, ["日期", "date"]));
          const category = String(pick(raw, ["類別", "类别", "科目", "category"])).trim();
          /* 戶號與姓名：支援新格式（分開兩欄）與舊格式（單一「對象」欄） */
          let unit = String(pick(raw, ["戶號", "户号", "unit", "門牌"])).trim();
          let name = String(pick(raw, ["姓名", "name"])).trim();
          if (!unit && !name) {
            const legacy = targetUnitNameOf(normalizeTarget(pick(raw, ["對象", "对象", "繳費人", "target"])));
            unit = legacy.unit;
            name = legacy.name;
          } else if (unit && !name) {
            name = residentNameOf(unit); /* 只填戶號時自動補上姓名 */
          }
          const target = [unit, name].filter(Boolean).join(" ");
          const amountText = String(pick(raw, ["金額", "金额", "amount"])).replace(/[,\s$]/g, "");
          const amount = Number(amountText);
          const bookName = String(pick(raw, ["帳本", "帐本", "帳戶", "book"])).trim();
          const months = parseMonths(pick(raw, ["沖銷月份", "冲销月份", "月份", "months"]));
          const receiptNo = String(pick(raw, ["單據編號", "单据编号", "receipt"])).trim();
          const note = String(pick(raw, ["備註", "备注", "note"])).trim();
          /* 收入折扣：折扣金額與折扣類別（僅收入適用） */
          let discount = 0;
          let discountCategory = "";
          if (kind === "income") {
            const discText = String(pick(raw, ["折扣金額", "折扣", "discount"])).replace(/[,\s$]/g, "");
            discount = discText ? Number(discText) : 0;
            if (!Number.isFinite(discount) || discount < 0) discount = 0;
            discountCategory = String(pick(raw, ["折扣類別", "折扣类别", "discountCategory"])).trim() || DEFAULT_DISCOUNT_CATEGORY;
          }
          const errs = [];
          if (!date) errs.push("日期格式錯誤");
          if (!category) errs.push("缺少類別");
          if (!amountText || !Number.isFinite(amount) || amount < 0) errs.push("金額無效");
          let bk = null;
          if (bookName) {
            bk = state.books.find(function (x) { return String(x.name || "") === bookName; });
            if (!bk) errs.push("找不到帳本「" + bookName + "」");
          }
          return {
            no: i + 1, kind: kind, date: date, category: category, target: target,
            unit: unit, name: name,
            amount: Number.isFinite(amount) ? amount : 0,
            bookId: bk ? String(bk.id) : "", bookName: bk ? String(bk.name || "") : "",
            months: months, receiptNo: receiptNo, note: note, errs: errs,
            discount: discount, discountCategory: discountCategory
          };
        };

        const m = openModal({
          title: "批次匯入" + (onlyKind ? (onlyKind === "expense" ? "支出" : "收入") : "財報") + "明細",
          width: "min(96vw, 900px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            '<div class="fin-hint">支援 Excel（.xlsx／.xls）與 CSV。欄位：' +
            (onlyKind ? "" : "類型（收入／支出）、") +
            '日期、類別、戶號、姓名（可只填戶號，系統自動補上姓名）、金額、帳本、沖銷月份（選填）、備註（選填）' +
            (onlyKind === "income" || !onlyKind ? "、折扣金額（選填，收入適用）、折扣類別（選填，收入適用）" : "") +
            '。「帳本」請填帳本名稱，找不到對應帳本者該列不匯入。單號由系統自動產生。' +
            (onlyKind ? " 本次匯入將全部視為「" + (onlyKind === "expense" ? "支出" : "收入") + "」。" : "") +
            '</div>' +
            '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
            '<button class="btn btn-ghost" type="button" id="fin_imp_tpl">下載匯入範本</button>' +
            '<input type="file" id="fin_imp_file" accept=".xlsx,.xls,.csv" style="' + inputStyle + 'flex:1 1 260px;"/>' +
            "</div>" +
            '<div id="fin_imp_summary" class="fin-stat-grid"></div>' +
            '<div id="fin_imp_list"></div>' +
            '<div id="fin_imp_err" style="display:none;padding:10px 12px;border-radius:12px;font-size:calc(12px * var(--fs, 1));font-weight:800;background:rgba(211,47,47,.08);color:#9f1c1c;border:1px solid rgba(211,47,47,.22);"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_imp_close">關閉</button>' +
            '<button class="btn btn-primary" type="button" id="fin_imp_ok" disabled>開始匯入</button>'
        });
        if (!m.modal) return;

        const q = function (sel) { return m.modal.querySelector(sel); };
        const errEl = q("#fin_imp_err");
        const showErr = function (msg) {
          if (!errEl) return;
          errEl.style.display = msg ? "block" : "none";
          errEl.textContent = msg || "";
        };
        const okBtn = q("#fin_imp_ok");
        const sumEl = q("#fin_imp_summary");
        const listEl = q("#fin_imp_list");

        const paint = function () {
          const good = parsed.filter(function (r) { return !r.errs.length; });
          const bad = parsed.filter(function (r) { return r.errs.length; });
          if (sumEl) {
            sumEl.innerHTML = statCard("讀取筆數", String(parsed.length), "#374151") +
              statCard("可匯入", String(good.length), "#15803d") +
              statCard("有錯誤（略過）", String(bad.length), bad.length ? "#b91c1c" : "#6b7280") +
              statCard("可匯入金額", fmtMoney(good.reduce(function (a, r) { return a + r.amount; }, 0)), "#0f766e");
          }
          if (listEl) {
            const show = parsed.slice(0, 200);
            const typeHeader = onlyKind ? "" : "<th>類型</th>";
            const showDiscount = onlyKind === "income" || !onlyKind;
            const discHeader = showDiscount ? "<th>折扣</th>" : "";
            listEl.innerHTML = parsed.length
              ? '<div class="fin-table-wrap"><table class="fin-table"><thead><tr>' +
                "<th>列</th>" + typeHeader + "<th>日期</th><th>類別</th><th>戶號</th><th>姓名</th><th>金額</th>" + discHeader + "<th>帳本</th><th>狀態</th>" +
                "</tr></thead><tbody>" +
                show.map(function (r, idx) {
                  const discCell = showDiscount
                    ? '<td class="num">' + (r.kind === "income" && r.discount > 0 ? fmtMoney(r.discount) : "—") + "</td>"
                    : "";
                  const editStyle = inputStyle + "padding:6px 8px;font-weight:700;";
                  return "<tr>" +
                    "<td>" + esc(String(r.no)) + "</td>" +
                    (onlyKind ? "" : "<td>" + (r.kind === "expense" ? "支出" : "收入") + "</td>") +
                    "<td>" + esc(r.date || "—") + "</td>" +
                    "<td>" + esc(r.category || "—") + "</td>" +
                    '<td><input data-imp-unit="' + idx + '" value="' + esc(r.unit || "") + '" style="' + editStyle + '"/></td>' +
                    '<td><input data-imp-name="' + idx + '" value="' + esc(r.name || "") + '" style="' + editStyle + '"/></td>' +
                    '<td class="num">' + fmtMoney(r.amount) + "</td>" +
                    discCell +
                    "<td>" + esc(r.bookName || "—") + "</td>" +
                    "<td>" + (r.errs.length
                      ? '<span class="fin-tag" style="background:rgba(185,28,28,.10);color:#b91c1c;">' + esc(r.errs.join("；")) + "</span>"
                      : '<span class="fin-tag" style="background:rgba(21,128,61,.12);color:#15803d;">可匯入</span>') + "</td>" +
                    "</tr>";
                }).join("") +
                "</tbody></table></div>" +
                (parsed.length > show.length ? '<div class="fin-hint">僅顯示前 200 列，其餘將一併匯入。</div>' : "")
              : "";
            /* 戶號／姓名可直接於預覽表編輯；只填戶號時自動補上姓名 */
            listEl.querySelectorAll("[data-imp-unit]").forEach(function (inp) {
              inp.onchange = function () {
                const r = parsed[Number(inp.getAttribute("data-imp-unit"))];
                if (!r) return;
                r.unit = String(inp.value || "").trim();
                if (!String(r.name || "").trim() && r.unit) {
                  const auto = residentNameOf(r.unit);
                  if (auto) {
                    r.name = auto;
                    const nameInp = listEl.querySelector('[data-imp-name="' + inp.getAttribute("data-imp-unit") + '"]');
                    if (nameInp) nameInp.value = auto;
                  }
                }
                r.target = [r.unit, r.name].filter(Boolean).join(" ");
              };
            });
            listEl.querySelectorAll("[data-imp-name]").forEach(function (inp) {
              inp.onchange = function () {
                const r = parsed[Number(inp.getAttribute("data-imp-name"))];
                if (!r) return;
                r.name = String(inp.value || "").trim();
                r.target = [r.unit, r.name].filter(Boolean).join(" ");
              };
            });
          }
          if (okBtn) {
            okBtn.disabled = !good.length;
            okBtn.textContent = good.length ? "匯入 " + good.length + " 筆" : "開始匯入";
          }
        };

        const tplBtn = q("#fin_imp_tpl");
        if (tplBtn) tplBtn.onclick = function () {
          const XLSX = window.XLSX;
          if (!XLSX) { showErr("Excel 元件尚未載入，請稍後再試"); return; }
          const bkName = state.books.length ? String(state.books[0].name || "") : "";
          const typeLabel = onlyKind === "expense" ? "支出" : onlyKind === "income" ? "收入" : "收入";
          const sampleCat = onlyKind === "expense" ? "清潔維護" : onlyKind === "income" ? "管理費" : "管理費";
          const sampleUnit = onlyKind === "expense" ? "" : "A-1-1";
          const sampleName = onlyKind === "expense" ? "大大清潔公司" : "王大明";
          const sampleAmt = onlyKind === "expense" ? 8000 : onlyKind === "income" ? 1500 : 1500;
          const sampleNote = onlyKind === "expense" ? "每月清潔" : onlyKind === "income" ? "當月管理費" : "當月管理費";
          const showDiscount = onlyKind === "income" || !onlyKind;
          const headers = onlyKind
            ? ["日期", "類別", "戶號", "姓名", "金額", "帳本", "沖銷月份", "備註"]
                .concat(showDiscount ? ["折扣金額", "折扣類別"] : [])
            : ["類型", "日期", "類別", "戶號", "姓名", "金額", "帳本", "沖銷月份", "備註"]
                .concat(showDiscount ? ["折扣金額", "折扣類別"] : []);
          const sample = onlyKind
            ? [todayStr(), sampleCat, sampleUnit, sampleName, sampleAmt, bkName, todayStr().slice(0, 7), sampleNote]
                .concat(showDiscount ? [15, DEFAULT_DISCOUNT_CATEGORY] : [])
            : [typeLabel, todayStr(), sampleCat, sampleUnit, sampleName, sampleAmt, bkName, todayStr().slice(0, 7), sampleNote]
                .concat(showDiscount ? [15, DEFAULT_DISCOUNT_CATEGORY] : []);
          try {
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, sample]), "匯入範本");
            XLSX.writeFile(wb, sanitizeFilename(cName) + "_財報系統_批次匯入範本_" + todayStr() + ".xlsx");
          } catch (e) {
            showErr("範本產生失敗：" + (e && e.message ? e.message : "請稍後再試"));
          }
        };

        const fileInput = q("#fin_imp_file");
        if (fileInput) fileInput.addEventListener("change", function () {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          const XLSX = window.XLSX;
          if (!XLSX) { showErr("Excel 元件尚未載入，請稍後再試"); return; }
          const reader = new FileReader();
          reader.onload = function () {
            try {
              const wb = XLSX.read(new Uint8Array(reader.result), { type: "array", cellDates: true });
              const sheet = wb.Sheets[wb.SheetNames[0]];
              const json = XLSX.utils.sheet_to_json(sheet, { defval: "" });
              parsed = json.map(normalize).filter(function (r) {
                return r.category || r.date || r.amount;
              });
              showErr(parsed.length ? "" : "檔案中沒有可讀取的資料列。");
              paint();
            } catch (e) {
              parsed = [];
              paint();
              showErr("檔案解析失敗：" + (e && e.message ? e.message : "請確認格式"));
            }
          };
          reader.onerror = function () { showErr("檔案讀取失敗，請再試一次。"); };
          reader.readAsArrayBuffer(file);
        });

        if (okBtn) okBtn.onclick = function () {
          if (okBtn.disabled) return;
          const good = parsed.filter(function (r) { return !r.errs.length; });
          /* 單號由系統自動產生（同類型、同日期依序遞增，確保不重複） */
          const reservedList = [];
          good.forEach(function (r) {
            r.receiptNo = nextReceiptNo(r.kind, r.date, "", reservedList);
            reservedList.push(r.receiptNo);
          });
          const incomeWithDisc = good.filter(function (r) { return r.kind === "income" && r.discount > 0; });
          const others = good.filter(function (r) { return !(r.kind === "income" && r.discount > 0); });
          const otherPayloads = others.map(function (r) {
            return {
              kind: r.kind, date: r.date, category: r.category, amount: r.amount,
              target: r.target, method: r.bookName, bookId: r.bookId, months: r.months,
              receiptNo: r.receiptNo, note: r.note
            };
          });
          okBtn.disabled = true;
          okBtn.textContent = "匯入中…";
          let totalCount = 0;
          /* 先儲存一般明細 */
          Model.saveTxBatch(db, cid, otherPayloads, { uid: context.uid, name: context.name }).then(function (n) {
            totalCount += n;
            /* 再逐一儲存有折扣的收入，並自動產生對應支出 */
            return Promise.all(incomeWithDisc.map(function (r) {
              const incomePayload = {
                kind: "income", date: r.date, category: r.category, amount: r.amount,
                target: r.target, method: r.bookName, bookId: r.bookId, months: r.months,
                receiptNo: r.receiptNo, note: r.note,
                discount: r.discount, discountCategory: r.discountCategory || DEFAULT_DISCOUNT_CATEGORY
              };
              return Model.saveTx(db, cid, incomePayload, { uid: context.uid, name: context.name }).then(function (incomeId) {
                const expReceiptNo = nextReceiptNo("expense", r.date, "", reservedList);
                reservedList.push(expReceiptNo);
                const expPayload = {
                  kind: "expense", date: r.date, category: r.discountCategory || DEFAULT_DISCOUNT_CATEGORY,
                  amount: r.discount, target: r.target, method: r.bookName, bookId: r.bookId,
                  months: r.months, receiptNo: expReceiptNo, note: "自動產生：對應收入單號 " + (r.receiptNo || incomeId) + " 之折扣",
                  linkedTxId: String(incomeId || "")
                };
                return Model.saveTx(db, cid, expPayload, { uid: context.uid, name: context.name }).then(function () {
                  return 2; /* 收入 + 自動支出 */
                });
              });
            }));
          }).then(function (discCounts) {
            const discTotal = (discCounts || []).reduce(function (a, b) { return a + b; }, 0);
            totalCount += discTotal;
            m.close();
            toast("已匯入 " + totalCount + " 筆財報明細" + (incomeWithDisc.length ? "（含 " + incomeWithDisc.length + " 筆自動產生的折扣支出）" : ""));
          }).catch(function (e) {
            okBtn.disabled = false;
            okBtn.textContent = "匯入 " + good.length + " 筆";
            showErr("匯入失敗：" + (e && e.message ? e.message : "請稍後再試"));
          });
        };

        const closeBtn = q("#fin_imp_close");
        if (closeBtn) closeBtn.onclick = function () { m.close(); };
        paint();
      };

      /* ---------------- 匯出 ---------------- */

      const doExportExcel = function (which) {
        if (which === "bank") {
          const list = state.activeBookId
            ? bookRecords(state.activeBookId)
            : state.books.reduce(function (acc, bk) {
                return acc.concat(bookRecords(bk.id));
              }, []);
          Export.toExcel({
            communityName: cName,
            txList: [],
            bankList: list,
            agg: Model.aggregate([], list, { from: "", to: "" }, state.books)
          });
          return;
        }
        if (which === "report") {
          const r = state.report;
          Export.toExcel({
            communityName: cName,
            txList: state.tx,
            bankList: state.bank,
            fees: reportFees(),
            agg: Model.aggregate(state.tx, state.bank, { from: r.from, to: r.to }, state.books)
          });
          return;
        }
        Export.toExcel({
          communityName: cName,
          txList: filterTx(which),
          bankList: [],
          agg: Model.aggregate(filterTx(which), [], { from: "", to: "" }, state.books)
        });
      };

      const doExportPdf = function () {
        const signItems = pdfSignsCfg();
        const nameInputStyle = "flex:1 1 auto;min-width:0;padding:8px 10px;border-radius:10px;" +
          "border:1px solid rgba(17,24,39,.12);font-weight:700;font-size:13px;";
        const m = openModal({
          title: "匯出報表 PDF",
          width: "min(92vw, 560px)",
          bodyHtml:
            '<div style="display:grid;gap:10px;">' +
            '<div style="font-weight:800;font-size:13px;">簽核欄位顯示</div>' +
            '<div class="fin-hint">勾選要顯示的簽核欄位（預設全選），將以一行顯示於報表末端；名稱可直接修改，修改後自動儲存。</div>' +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px;">' +
            signItems.map(function (n, i) {
              return '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
                '<label style="display:flex;align-items:center;cursor:pointer;flex:0 0 auto;">' +
                '<input type="checkbox" data-fin-pdf-sign="' + i + '" checked style="width:16px;height:16px;accent-color:#d32f2f;"/>' +
                "</label>" +
                '<input type="text" data-fin-pdf-sign-name="' + i + '" value="' + esc(n) + '" maxlength="20"' +
                (canWrite ? "" : " disabled") + ' style="' + nameInputStyle + '"/>' +
                "</div>";
            }).join("") +
            "</div></div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_pdf_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_pdf_go">匯出 PDF</button>'
        });
        if (!m.modal) return;
        const q = function (sel) { return m.modal.querySelector(sel); };
        /* 讀取目前輸入框中的簽核欄位名稱（依序） */
        const readSignNames = function () {
          const arr = [];
          m.modal.querySelectorAll("[data-fin-pdf-sign-name]").forEach(function (el) {
            arr.push(String(el.value || "").trim());
          });
          return arr;
        };
        /* 名稱修改後（失焦）自動儲存為自訂名稱 */
        m.modal.querySelectorAll("[data-fin-pdf-sign-name]").forEach(function (el) {
          el.addEventListener("change", function () {
            if (!canWrite) return;
            const next = currentConfig();
            next.pdfSigns = Model.normalizePdfSigns(readSignNames());
            saveConfig(next, "已儲存簽核欄位名稱");
          });
        });
        const cancelBtn = q("#fin_pdf_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };
        const goBtn = q("#fin_pdf_go");
        if (goBtn) goBtn.onclick = function () {
          const names = readSignNames();
          const selected = [];
          m.modal.querySelectorAll("[data-fin-pdf-sign]").forEach(function (cb) {
            if (!cb.checked) return;
            const idx = Number(cb.getAttribute("data-fin-pdf-sign"));
            const name = String(names[idx] || "").trim();
            if (name) selected.push(name);
          });
          const r = state.report;
          const presetLabel = { day: "本日", month: "本月", year: "本年", custom: "自訂" }[r.preset] || "自訂";
          goBtn.disabled = true;
          goBtn.textContent = "產生中…";
          Export.toPdf({
            communityName: cName,
            preset: r.preset,
            rangeLabel: presetLabel,
            exportedBy: String(context.name || "").trim(),
            note: String(((r.notes || {})[r.preset]) || ""),
            fees: reportFees(),
            txList: state.tx,
            bankList: state.bank,
            books: state.books,
            pdfHeader: pdfHeaderCfg(),
            signatures: selected,
            agg: Model.aggregate(state.tx, state.bank, { from: r.from, to: r.to }, state.books)
          }).then(function (ok) {
            goBtn.disabled = false;
            goBtn.textContent = "匯出 PDF";
            if (ok) { m.close(); toast("已產生 PDF"); }
          });
        };
      };

      /** 收入／支出明細：列印目前篩選後的明細清單 */
      const printTx = function (kind) {
        const meta = KIND[kind];
        const f = state.filters[kind] || {};
        const list = filterTx(kind);
        if (!list.length) { toast("目前沒有可列印的" + meta.label + "資料", true); return; }
        const rows = list.map(function (t) {
          return {
            date: String(t.date || ""),
            receiptNo: String(t.receiptNo || ""),
            unit: residentUnitOf(t.target),
            target: String(t.target || ""),
            method: String(t.method || ""),
            amount: toNum(t.amount, 0),
            operator: String(t.createdBy || "")
          };
        });
        const printEl = document.createElement("div");
        printEl.className = "fin-print";
        printEl.innerHTML = Export.buildDetailPrintHtml({
          communityName: cName,
          kind: kind,
          rows: rows,
          from: String(f.from || ""),
          to: String(f.to || ""),
          categoryLabel: String(f.category || ""),
          targetLabel: String(f.target || ""),
          pdfHeader: pdfHeaderCfg(),
          exportedBy: String(context.name || "").trim()
        });
        return Export.printNode(printEl).then(function (ok) {
          if (!ok) toast("列印視窗開啟失敗", true);
        });
      };

      /** 收入／支出明細：匯出 PDF（可設定類別、對象、日期區間） */
      const openTxPdfModal = function (kind) {
        const meta = KIND[kind];
        const f = state.filters[kind] || {};
        const cats = cfgList(CATEGORY_KEYS[kind] || "incomeCategories");
        const targets = [];
        state.tx.forEach(function (t) {
          if (kind === "expense" ? t.kind !== "expense" : t.kind === "expense") return;
          const v = String(t.target || "").trim();
          if (v && targets.indexOf(v) === -1) targets.push(v);
        });
        targets.sort(function (a, b) { return a.localeCompare(b, "zh-Hant"); });
        const curCat = cats.indexOf(f.category) !== -1 ? f.category : "";
        const curTarget = targets.indexOf(f.target) !== -1 ? f.target : "";
        const m = openModal({
          title: "匯出" + meta.label + "明細 PDF",
          width: "min(92vw, 520px)",
          bodyHtml:
            '<div style="display:grid;gap:12px;">' +
            field("類別", '<select id="fin_txpdf_cat" style="' + inputStyle + '"><option value="">全部類別</option>' +
              cats.map(function (c) {
                return '<option value="' + esc(c) + '"' + (curCat === c ? " selected" : "") + ">" + esc(c) + "</option>";
              }).join("") + "</select>") +
            field("對象", '<select id="fin_txpdf_target" style="' + inputStyle + '"><option value="">全部對象</option>' +
              targets.map(function (c) {
                return '<option value="' + esc(c) + '"' + (curTarget === c ? " selected" : "") + ">" + esc(c) + "</option>";
              }).join("") + "</select>") +
            '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">' +
            field("起始日期", '<input type="date" id="fin_txpdf_from" value="' + esc(String(f.from || "")) + '" style="' + inputStyle + '"/>') +
            field("結束日期", '<input type="date" id="fin_txpdf_to" value="' + esc(String(f.to || "")) + '" style="' + inputStyle + '"/>') +
            "</div>" +
            '<div class="fin-hint" id="fin_txpdf_hint"></div>' +
            "</div>",
          footerHtml:
            '<button class="btn btn-ghost" type="button" id="fin_txpdf_cancel">取消</button>' +
            '<button class="btn btn-primary" type="button" id="fin_txpdf_go">匯出 PDF</button>'
        });
        if (!m.modal) return;
        const q = function (sel) { return m.modal.querySelector(sel); };
        const hintEl = q("#fin_txpdf_hint");
        const collect = function () {
          return {
            cat: String((q("#fin_txpdf_cat") || {}).value || ""),
            target: String((q("#fin_txpdf_target") || {}).value || ""),
            from: String((q("#fin_txpdf_from") || {}).value || ""),
            to: String((q("#fin_txpdf_to") || {}).value || "")
          };
        };
        const filtered = function (o) {
          return state.tx.filter(function (t) {
            if (kind === "expense" ? t.kind !== "expense" : t.kind === "expense") return false;
            if (o.cat && t.category !== o.cat) return false;
            if (o.target && String(t.target || "") !== o.target) return false;
            const d = String(t.date || "");
            if (o.from && d < o.from) return false;
            if (o.to && d > o.to) return false;
            return true;
          });
        };
        const setHint = function (msg) { if (hintEl) hintEl.textContent = msg || ""; };
        const refreshHint = function () {
          const o = collect();
          if (o.from && o.to && o.from > o.to) { setHint("起始日期不可晚於結束日期。"); return; }
          setHint("符合條件共 " + filtered(o).length + " 筆，將匯出為 PDF 明細清單。");
        };
        ["#fin_txpdf_cat", "#fin_txpdf_target", "#fin_txpdf_from", "#fin_txpdf_to"].forEach(function (sel) {
          const el = q(sel);
          if (el) el.addEventListener("change", refreshHint);
        });
        refreshHint();
        const cancelBtn = q("#fin_txpdf_cancel");
        if (cancelBtn) cancelBtn.onclick = function () { m.close(); };
        const goBtn = q("#fin_txpdf_go");
        if (goBtn) goBtn.onclick = function () {
          const o = collect();
          if (o.from && o.to && o.from > o.to) { setHint("起始日期不可晚於結束日期。"); return; }
          const list = filtered(o);
          if (!list.length) { setHint("此條件沒有資料，請調整後再匯出。"); return; }
          const rows = list.map(function (t) {
            return {
              date: String(t.date || ""),
              receiptNo: String(t.receiptNo || ""),
              unit: residentUnitOf(t.target),
              target: String(t.target || ""),
              method: String(t.method || ""),
              amount: toNum(t.amount, 0),
              operator: String(t.createdBy || "")
            };
          });
          goBtn.disabled = true;
          goBtn.textContent = "產生中…";
          Export.detailToPdf({
            communityName: cName,
            kind: kind,
            rows: rows,
            from: o.from,
            to: o.to,
            categoryLabel: o.cat,
            targetLabel: o.target,
            pdfHeader: pdfHeaderCfg(),
            exportedBy: String(context.name || "").trim()
          }).then(function (ok) {
            goBtn.disabled = false;
            goBtn.textContent = "匯出 PDF";
            if (ok) { m.close(); toast("已產生 PDF"); }
          });
        };
      };

      /* ---------------- 啟動 ---------------- */

      /* 姓名補正：呼叫端未帶姓名時，查詢 users/{uid} 取回真實姓名後重繪 */
      const loadActorName = function () {
        const uid = String(context.uid || "").trim();
        if (givenName || !uid) return;
        db.collection("users").doc(uid).get().then(function (doc) {
          const d = (doc && doc.exists && doc.data()) || {};
          const real = String(d.displayName || d.name || d.realName || d.userName || "").trim();
          if (!real || real === context.name) return;
          context.name = real;
          render();
        }).catch(function () { /* 忽略（無權限或查無資料） */ });
      };

      render();
      /* 視窗尺寸或字級變更時，重新量測固定區高度以更新表頭 sticky 位移 */
      state.onWinResize = function () { syncStickyOffset(); };
      window.addEventListener("resize", state.onWinResize);
      loadActorName();
      subscribeTx();
      subscribeBank();
      subscribeBooks();
      subscribeConfig();
      subscribeCommunity();
      subscribeResidents();
      subscribeSpaces();
      subscribeFees();
      subscribeFeeExtras();
      subscribeBudgets();
      subscribeNotices();
      subscribeAudits();
    }
  };

  const inputStyle = "padding:10px 12px;border-radius:12px;border:1px solid rgba(17,24,39,.12);width:100%;font-weight:700;";

  function field(label, controlHtml) {
    return '<div class="field" style="gap:2px;margin:0;"><label style="font-size:calc(11px * var(--fs, 1));font-weight:800;color:#6b7280;">' +
      esc(label) + "</label>" + controlHtml + "</div>";
  }

  window.NwFinance = {
    Model: Model,
    UI: UI,
    Export: Export
  };
})();
