(() => {
  const firebaseConfig = window.FIREBASE_CONFIG;
  if (!firebaseConfig) throw new Error("Missing FIREBASE_CONFIG");

  try {
    firebase.initializeApp(firebaseConfig);
  } catch {}
  const auth = firebase.auth();
  const db = firebase.firestore();
  const FieldValue = firebase.firestore.FieldValue;
  try {
    db.settings({
      experimentalAutoDetectLongPolling: true,
      experimentalForceLongPolling: true,
      useFetchStreams: false,
      ignoreUndefinedProperties: true,
    });
  } catch {}

  const STORAGE_CONFIG = "csp_config_v1";
  const STORAGE_ACCOUNTS = "csp_accounts_v1";
  const STORAGE_ACTIVE_COMMUNITY = "csp_active_community_v1";
  const STORAGE_LAST_PAGE = "csp_system_page_v1";
  const STORAGE_AREA_FILTER = "csp_community_area_filter_v1";
  const STORAGE_ROW_D_RULES_MIGRATION = "csp_rowd_rules_migration_v1";
  const PAGES = ["accounts", "community", "board", "table", "shop", "features", "links"];
  const ACCOUNT_ROLE_META = Object.freeze({
    resident: { label: "住戶", roleValue: "住戶", sessionRole: "resident", page: "member.html" },
    board: { label: "看板", roleValue: "看板", sessionRole: "board", page: "ead.html" },
    table: { label: "桌板", roleValue: "桌板", sessionRole: "table", page: "tad.html" },
    shop: { label: "商店", roleValue: "商店", sessionRole: "shop", page: "shop.html" },
    community: { label: "社區", roleValue: "社區", sessionRole: "community", page: "admin.html" },
    worker: { label: "工作", roleValue: "工作", sessionRole: "worker", page: "worker-clean.html" },
    company: { label: "幹部", roleValue: "幹部", sessionRole: "worker", page: "worker-company.html" },
    admin: { label: "系統管理員", roleValue: "系統管理員", sessionRole: "admin", page: "system.html" },
  });
  const ACCOUNT_ROLE_VIEWS = ["resident", "board", "table", "shop", "community", "worker", "company", "admin"];
  const COMMUNITY_LIKE_ROLE_VIEWS = new Set(["community", "board", "table", "shop", "worker", "company"]);
  // 「工作」子分頁可建立的職務類別（未來擴充：機電、保全等）
  const WORK_ROLE_CATEGORIES = ["總幹事", "秘書", "清潔", "機電", "保全"];
  // 「幹部」子分頁可建立的職務類別
  const COMPANY_ROLE_CATEGORIES = ["督導", "課長", "襄理", "處長", "特助", "協理", "行政"];

  function normalizeAccountRoleView(input) {
    const raw = String(input || "").trim().toLowerCase();
    if (ACCOUNT_ROLE_META[raw]) return raw;
    if (raw === "系統管理員" || raw === "系統管理者" || raw === "系統") return "admin";
    if (raw === "社區") return "community";
    if (raw === "住戶") return "resident";
    if (raw === "看板") return "board";
    if (raw === "桌板") return "table";
    if (raw === "商店") return "shop";
    if (raw === "工作" || raw === "清潔" || raw === "機電" || raw === "總幹事" || raw === "秘書" || raw === "保全" || raw === "清潔人員") return "worker";
    if (raw === "幹部" || raw === "督導" || raw === "課長" || raw === "襄理" || raw === "處長" || raw === "特助" || raw === "協理" || raw === "行政") return "company";
    return "";
  }

  function getAccountRoleMeta(view) {
    return ACCOUNT_ROLE_META[normalizeAccountRoleView(view) || "resident"] || ACCOUNT_ROLE_META.resident;
  }

  function getAccountRoleLabel(view) {
    return getAccountRoleMeta(view).label;
  }

  function viewToStoredRoleValue(view) {
    return getAccountRoleMeta(view).roleValue;
  }

  function storedRoleValueToView(role) {
    return normalizeAccountRoleView(role) || "resident";
  }

  function buildRoleTargetUrl(view, communityKey) {
    const v = normalizeAccountRoleView(view);
    const key = String(communityKey || "").trim();
    if (v === "admin") return "system.html";
    const cPart = key && key !== "default" ? `?c=${encodeURIComponent(key)}` : "";
    if (v === "community") return `admin.html${cPart}#community/community-dashboard`;
    if (v === "board") return `ead.html${cPart}`;
    if (v === "table") return `tad.html${cPart}`;
    if (v === "shop") return `shop.html${cPart}`;
    if (v === "worker") return `worker-clean.html${cPart}`;
    if (v === "company") return `worker-company.html${cPart}`;
    return `member.html${cPart}`;
  }

  const state = {
      communities: [],
      configByCommunityId: new Map(),
      unsubCommunities: null,
      unsubConfig: null,
      unsubResidents: null,
      currentPage: "accounts",
      communityAreaFilter: "住戶",
      accountsRoleView: "resident",
      categoryFilter: "__all__",
      search: "",
    };

  const COMMUNITY_ADMIN_PERMISSION_CATALOG = [
    { id: "community-dashboard", label: "總覽", desc: "社區後台首頁總覽卡片", tabs: [] },
    { id: "parcel", label: "包裹郵件", desc: "登記到貨、通知住戶、領取簽收", tabs: [
      { id: "pending", label: "待領取" }, { id: "received", label: "已領取" },
    ] },
    { id: "visitor", label: "訪客登記", desc: "到訪資訊、車牌、進出時間管理", tabs: [
      { id: "pending", label: "待審訪客" }, { id: "approved", label: "核准訪客" },
      { id: "inside", label: "入內訪客" }, { id: "history", label: "歷史訪客" },
    ] },
    { id: "residents", label: "住戶造冊", desc: "住戶/承租/車位/聯絡方式彙整", tabs: [
      { id: "pending", label: "待審帳號" }, { id: "list", label: "住戶造冊" },
      { id: "points", label: "住戶點數" }, { id: "chatphone", label: "對講機" },
    ] },
    { id: "facility", label: "設施預約", desc: "時段控管、名額與審核流程", tabs: [
      { id: "all", label: "全部預約" }, { id: "recent", label: "近期預約" },
      { id: "checkedIn", label: "已報到" }, { id: "expired", label: "已逾期" },
    ] },
    { id: "bulletin", label: "公告系統", desc: "分類公告、置頂、閱讀回覆", tabs: [
      { id: "community", label: "社區園地" }, { id: "finance", label: "財務報表" },
      { id: "meeting", label: "會議紀錄" }, { id: "repair", label: "修繕報告" },
    ] },
    { id: "parking", label: "綠色停車", desc: "電動車/節能車位管理與登記", tabs: [
      { id: "fees", label: "收費管理" }, { id: "bookings", label: "已預約項目" },
      { id: "history", label: "歷史預約" }, { id: "listings", label: "車位管理" },
    ] },
    { id: "parking-space", label: "車位管理", desc: "社區所有停車位管理（汽車/機車/自行車），與住戶造冊、財報、綠色停車連通", tabs: [
      { id: "car", label: "汽車" }, { id: "settings", label: "設定" },
    ] },
    { id: "clean", label: "清潔通報", desc: "環境髒亂、垃圾清理、消毒時程通報", tabs: [] },
    { id: "patrol-report", label: "巡邏通報", desc: "社區巡邏、異常回報與人員指派", tabs: [] },
    { id: "activity", label: "社區活動", desc: "活動行事曆、報名、照片與成果分享", tabs: [
      { id: "video", label: "影片" }, { id: "photo", label: "相片" },
    ] },
    { id: "live-meeting", label: "區大直播", desc: "直播室預約、時段管理與會議記錄", tabs: [
      { id: "live", label: "直播" }, { id: "history", label: "歷史影片" },
    ] },
    { id: "digital-signage", label: "電子看版", desc: "社區公告、活動訊息與即時資訊顯示", tabs: [] },
    { id: "company-support", label: "公司支援", desc: "回報需求、聯絡紀錄與處理進度", tabs: [] },
    { id: "meter-reading", label: "抄表紀錄", desc: "水電瓦斯抄表登記、批量匯入、審核核異與統計分析", tabs: [
      { id: "pending", label: "待處理" }, { id: "create", label: "手動登記" },
      { id: "import", label: "匯入/匯出" }, { id: "stats", label: "統計分析" },
    ] },
    { id: "community-staff", label: "管理帳號", desc: "管理社區後台登入帳號（總幹事／秘書／保全）", tabs: [] },
    { id: "suite", label: "套房專區", desc: "客製化電費、水費、維護費、其他費用公式計算", tabs: [] },
    { id: "finance", label: "財報系統", desc: "總覽、收入／支出明細、銀行明細、管理費、報表匯出、類別名單與設定", tabs: [
      { id: "overview", label: "總覽" },
      { id: "income", label: "收入明細" }, { id: "expense", label: "支出明細" },
      { id: "bank", label: "銀行明細" }, { id: "fees", label: "管理費" }, { id: "report", label: "報表匯出" },
      { id: "incomeCats", label: "收入名單" }, { id: "expenseCats", label: "支出名單" },
      { id: "settings", label: "設定" },
    ] },
    { id: "checkin-vote", label: "報到投票", desc: "活動報到、投票與統計結果", tabs: [] },
    { id: "assignments", label: "交辦事項", desc: "派工、追蹤進度、回報與結案", tabs: [] },
    { id: "duty", label: "勤務管理", desc: "排班、值勤紀錄與交接", tabs: [] },
    { id: "care", label: "關懷救護", desc: "緊急聯絡、救護資訊與關懷通報", tabs: [
      { id: "sos", label: "住戶SOS" }, { id: "72h", label: "72小時" }, { id: "reminder", label: "提醒" },
    ] },
    { id: "life", label: "生活服務", desc: "管家/修繕/代收代送與便民服務", tabs: [] },
  ];

  function getCommunityEnabledModules(communityId) {
    const cid = String(communityId || "").trim() || "default";
    const alwaysEnabledIds = new Set(
      COMMUNITY_ADMIN_PERMISSION_CATALOG
        .map((page) => String(page.id || ""))
        .filter((pid) => !catalogCommunityButtons.some((b) => String(b.id || "") === pid))
    );
    alwaysEnabledIds.add("community-dashboard");
    let cfg = null;
    try {
      if (state.configByCommunityId && typeof state.configByCommunityId.get === "function") {
        cfg = state.configByCommunityId.get(cid);
      }
    } catch {}
    if (!cfg || typeof cfg !== "object") {
      try {
        if (typeof loadConfig === "function") {
          const lc = loadConfig(cid);
          cfg = lc && typeof lc === "object" ? lc : null;
        }
      } catch {}
    }
    const communityButtons = (cfg && cfg.communityButtons && typeof cfg.communityButtons === "object")
      ? cfg.communityButtons
      : Object.fromEntries(catalogCommunityButtons.map((x) => [String(x.id || ""), { enabled: true, url: String(x.defaultUrl || "") }]));
    const enabled = new Set(Array.from(alwaysEnabledIds));
    catalogCommunityButtons.forEach((button) => {
      const bid = String(button.id || "");
      const entry = communityButtons[bid];
      const isOn = !entry || entry.enabled !== false;
      if (isOn) enabled.add(bid);
    });
    if (!state.configByCommunityId.has(cid)) {
      try {
        if (typeof configDocRef === "function") {
          const ref = configDocRef(cid);
          if (ref && typeof ref.get === "function") {
            ref.get().then((doc) => {
              if (doc && doc.exists) {
                state.configByCommunityId.set(cid, doc.data() || {});
              } else {
                state.configByCommunityId.set(cid, {});
              }
            }).catch(() => {
              state.configByCommunityId.set(cid, {});
            });
          }
        }
      } catch {}
    }
    return enabled;
  }

  function defaultCommunityPermissionsFor(category, enabledSet) {
    const cat = String(category || "").trim();
    const perms = {
      pages: {},
    };
    const isAdmin = cat === "管理員";
    const validSet = (enabledSet instanceof Set) ? enabledSet : null;
    COMMUNITY_ADMIN_PERMISSION_CATALOG.forEach((page) => {
      const pageOn = !validSet || validSet.has(String(page.id || ""));
      perms.pages[page.id] = {
        view: pageOn,
        tabs: {},
      };
      page.tabs.forEach((tab) => {
        perms.pages[page.id].tabs[tab.id] = { view: pageOn, edit: isAdmin && pageOn };
      });
      perms.pages[page.id].edit = isAdmin && pageOn;
    });
    if (!isAdmin) {
      const guardPages = ["community-staff", "suite", "finance", "duty"];
      const fullEditPages = ["parcel", "visitor", "residents", "clean", "patrol-report"];
      Object.keys(perms.pages).forEach((pid) => {
        const p = perms.pages[pid];
        const pageOn = !validSet || validSet.has(pid);
        if (!pageOn) {
          p.view = false;
          p.edit = false;
          Object.keys(p.tabs || {}).forEach((tid) => {
            p.tabs[tid] = p.tabs[tid] || {};
            p.tabs[tid].view = false;
            p.tabs[tid].edit = false;
          });
          return;
        }
        if (guardPages.indexOf(pid) !== -1) {
          p.view = cat === "總幹事" || cat === "秘書";
          p.edit = cat === "總幹事" || cat === "秘書";
          Object.keys(p.tabs || {}).forEach((tid) => {
            p.tabs[tid] = p.tabs[tid] || {};
            p.tabs[tid].view = p.view;
            p.tabs[tid].edit = p.edit;
          });
          return;
        }
        if (fullEditPages.indexOf(pid) !== -1) {
          p.edit = true;
          Object.keys(p.tabs || {}).forEach((tid) => {
            p.tabs[tid] = p.tabs[tid] || {};
            p.tabs[tid].edit = true;
          });
          return;
        }
        if (pid === "meter-reading") {
          p.edit = cat === "總幹事" || cat === "秘書";
          Object.keys(p.tabs || {}).forEach((tid) => {
            p.tabs[tid] = p.tabs[tid] || {};
            if (tid === "pending" || tid === "create") p.tabs[tid].edit = true;
            else p.tabs[tid].edit = p.edit;
          });
          return;
        }
        if (pid === "care") {
          p.edit = cat === "總幹事" || cat === "保全";
          Object.keys(p.tabs || {}).forEach((tid) => {
            p.tabs[tid] = p.tabs[tid] || {};
            if (tid === "sos") p.tabs[tid].edit = true;
            else p.tabs[tid].edit = p.edit;
          });
          return;
        }
        if (pid === "bulletin" || pid === "activity" || pid === "live-meeting") {
          p.edit = cat === "總幹事" || cat === "秘書";
          Object.keys(p.tabs || {}).forEach((tid) => {
            p.tabs[tid] = p.tabs[tid] || {};
            p.tabs[tid].edit = p.edit;
          });
        }
      });
    }
    return perms;
  }

  function normalizeCommunityPermissions(raw, fallbackCategory, enabledSet) {
    const fallback = defaultCommunityPermissionsFor(fallbackCategory || "", enabledSet);
    const validSet = (enabledSet instanceof Set) ? enabledSet : null;
    if (!raw || typeof raw !== "object") return fallback;
    const pages = (raw && raw.pages && typeof raw.pages === "object") ? raw.pages : {};
    const out = { pages: {} };
    COMMUNITY_ADMIN_PERMISSION_CATALOG.forEach((page) => {
      const pid = String(page.id || "");
      const pageOn = !validSet || validSet.has(pid);
      const srcExists = !!pages[pid] && typeof pages[pid] === "object";
      const srcP = srcExists ? pages[pid] : {};
      const defP = fallback.pages[pid] || {};
      // 已儲存的布林值優先；缺少時才用類別預設，且不可用預設覆蓋使用者的取消勾選。
      let pageView = pageOn && (typeof srcP.view === "boolean" ? srcP.view : true);
      let pageEdit = pageOn && (typeof srcP.edit === "boolean" ? srcP.edit : Boolean(defP.edit));
      // 依賴關係：不能查看就不能編輯；可編輯必須能查看。
      if (!pageView) pageEdit = false;
      if (pageEdit) pageView = true;
      const pageObj = {
        view: pageView,
        edit: pageEdit,
        tabs: {},
      };
      page.tabs.forEach((tab) => {
        const srcT = (srcP.tabs && typeof srcP.tabs === "object" && typeof srcP.tabs[tab.id] === "object") ? srcP.tabs[tab.id] : null;
        const defT = (defP.tabs && defP.tabs[tab.id]) ? defP.tabs[tab.id] : {};
        let tView = pageOn && (srcT && typeof srcT.view === "boolean" ? srcT.view : true);
        let tEdit = pageOn && (srcT && typeof srcT.edit === "boolean" ? srcT.edit : Boolean(defT.edit));
        if (!tView) tEdit = false;
        if (tEdit) tView = true;
        if (!pageView) {
          tView = false;
          tEdit = false;
        }
        pageObj.tabs[tab.id] = { view: tView, edit: tEdit };
      });
      out.pages[pid] = pageObj;
    });
    return out;
  }

  function cloneCommunityPermissions(p, enabledSet) {
    const base = normalizeCommunityPermissions(p || null, "管理員", enabledSet);
    return JSON.parse(JSON.stringify(base));
  }

  function escapeHtml(s) {
    const raw = s == null ? "" : String(s);
    return raw
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function buildCommunityPermissionGridHtml(perms, containerId, gridTitle, enabledSet) {
    const validSet = (enabledSet instanceof Set) ? enabledSet : null;
    const P = normalizeCommunityPermissions(perms || null, "管理員", enabledSet);
    const rows = [];
    rows.push(`
      <div style="padding:10px 14px;border:1px solid rgba(17,24,39,0.08);border-radius:16px;background:#f3f4f6;display:grid;grid-template-columns:minmax(0,1fr) 110px 110px;gap:12px;align-items:center;margin-bottom:8px;font-weight:900;font-size:13px;">
        <div>${escapeHtml(gridTitle || "社區後台分頁 / 子分頁權限")}</div>
        <div style="text-align:center;">查看</div>
        <div style="text-align:center;">編輯</div>
      </div>
    `);
    COMMUNITY_ADMIN_PERMISSION_CATALOG.forEach((page, pIdx) => {
      if (validSet && !validSet.has(String(page.id || ""))) return;
      const pData = P.pages[page.id] || { view: true, edit: false, tabs: {} };
      const pId = (containerId ? containerId + "_" : "") + "p_" + String(pIdx);
      rows.push(`
        <div style="display:grid;grid-template-columns:minmax(0,1fr) 110px 110px;gap:12px;align-items:center;padding:10px 12px;border:1px solid rgba(17,24,39,0.08);border-radius:14px;background:#fff;margin-bottom:8px;">
          <div style="display:grid;gap:2px;">
            <label class="check" style="display:flex;align-items:flex-start;gap:8px;margin:0;font-weight:900;color:#111827;">
              <input type="checkbox" data-perm-page="${escapeHtml(page.id)}" data-perm-kind="view" ${pData.view ? "checked" : ""} style="margin-top:3px;">
              <div style="display:grid;gap:2px;min-width:0;">
                <span>${escapeHtml(page.label)}</span>
                <small style="color:#6b7280;font-weight:600;">${escapeHtml(page.desc || "")}</small>
              </div>
            </label>
          </div>
          <div style="text-align:center;">
            <label class="check-inline" style="justify-content:center;margin:0;">
              <input type="checkbox" data-perm-page="${escapeHtml(page.id)}" data-perm-kind="view_master" ${pData.view ? "checked" : ""} aria-label="${escapeHtml(page.label)} 查看">
            </label>
          </div>
          <div style="text-align:center;">
            <label class="check-inline" style="justify-content:center;margin:0;">
              <input type="checkbox" data-perm-page="${escapeHtml(page.id)}" data-perm-kind="edit" ${pData.edit ? "checked" : ""} aria-label="${escapeHtml(page.label)} 編輯">
            </label>
          </div>
        </div>
      `);
      if (page.tabs && page.tabs.length) {
        const tabRows = page.tabs.map((tab, tIdx) => {
          const tData = (pData.tabs && pData.tabs[tab.id]) ? pData.tabs[tab.id] : { view: true, edit: false };
          return `
            <div style="display:grid;grid-template-columns:minmax(0,1fr) 110px 110px;gap:12px;align-items:center;padding:8px 12px 8px 28px;border:1px dashed rgba(17,24,39,0.08);border-radius:12px;background:#fafbfc;margin-top:-4px;margin-bottom:8px;">
              <div style="font-weight:700;color:#374151;font-size:13px;">
                <span style="display:inline-block;margin-right:6px;color:#6b7280;">子分頁：</span>${escapeHtml(tab.label)}
              </div>
              <div style="text-align:center;">
                <label class="check-inline" style="justify-content:center;margin:0;">
                  <input type="checkbox" data-perm-page="${escapeHtml(page.id)}" data-perm-tab="${escapeHtml(tab.id)}" data-perm-kind="view" ${tData.view ? "checked" : ""} aria-label="${escapeHtml(page.label + "-" + tab.label)} 查看">
                </label>
              </div>
              <div style="text-align:center;">
                <label class="check-inline" style="justify-content:center;margin:0;">
                  <input type="checkbox" data-perm-page="${escapeHtml(page.id)}" data-perm-tab="${escapeHtml(tab.id)}" data-perm-kind="edit" ${tData.edit ? "checked" : ""} aria-label="${escapeHtml(page.label + "-" + tab.label)} 編輯">
                </label>
              </div>
            </div>
          `;
        });
        rows.push(tabRows.join(""));
      }
    });
    rows.push(`
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:4px;">
        <button class="btn btn-sm btn-ghost" type="button" data-perm-action="view-all">全部可視</button>
        <button class="btn btn-sm btn-ghost" type="button" data-perm-action="edit-all">全部可編輯</button>
        <button class="btn btn-sm btn-ghost" type="button" data-perm-action="reset">依類別預設</button>
      </div>
    `);
    return rows.join("");
  }

  function readCommunityPermissionsFromDom(rootEl, fallbackCategory, enabledSet) {
    const validSet = (enabledSet instanceof Set) ? enabledSet : null;
    if (!rootEl) return defaultCommunityPermissionsFor(fallbackCategory || "", enabledSet);
    const P = defaultCommunityPermissionsFor(fallbackCategory || "", enabledSet);
    rootEl.querySelectorAll("[data-perm-page]").forEach((el) => {
      const pid = String(el.getAttribute("data-perm-page") || "").trim();
      const tid = String(el.getAttribute("data-perm-tab") || "").trim();
      const kind = String(el.getAttribute("data-perm-kind") || "").trim();
      const checked = !!el.checked;
      if (!pid || !P.pages[pid]) return;
      if (validSet && !validSet.has(pid)) return;
      if (!tid) {
        if (kind === "view" || kind === "view_master") P.pages[pid].view = checked;
        if (kind === "edit") P.pages[pid].edit = checked;
      } else {
        if (!P.pages[pid].tabs) P.pages[pid].tabs = {};
        if (!P.pages[pid].tabs[tid]) P.pages[pid].tabs[tid] = { view: true, edit: false };
        if (kind === "view") P.pages[pid].tabs[tid].view = checked;
        if (kind === "edit") P.pages[pid].tabs[tid].edit = checked;
      }
    });
    Object.keys(P.pages).forEach((pid) => {
      const page = P.pages[pid];
      const pageOn = !validSet || validSet.has(pid);
      if (!pageOn) {
        page.view = false;
        page.edit = false;
        Object.keys(page.tabs || {}).forEach((tid) => {
          page.tabs[tid] = page.tabs[tid] || {};
          page.tabs[tid].view = false;
          page.tabs[tid].edit = false;
        });
        return;
      }
      if (!page.view) {
        page.edit = false;
        Object.keys(page.tabs || {}).forEach((tid) => {
          page.tabs[tid] = page.tabs[tid] || {};
          page.tabs[tid].view = false;
          page.tabs[tid].edit = false;
        });
      } else {
        Object.keys(page.tabs || {}).forEach((tid) => {
          const t = page.tabs[tid] = page.tabs[tid] || {};
          if (!t.view) t.edit = false;
          if (t.edit) t.view = true;
        });
        if (page.edit) {
          Object.keys(page.tabs || {}).forEach((tid) => {
            const t = page.tabs[tid] = page.tabs[tid] || {};
            t.view = true;
            t.edit = true;
          });
        }
      }
    });
    return P;
  }

  try {
    const raw = String(location.hash || "").replace(/^#/, "");
    const seg = raw ? raw.split(/[/?]/)[0] : "";
    if (PAGES.includes(seg)) state.currentPage = seg;
  } catch {}
  try {
    if (!state.currentPage || state.currentPage === "accounts") {
      const savedPage = String(localStorage.getItem(STORAGE_LAST_PAGE) || "");
      if (PAGES.includes(savedPage)) state.currentPage = savedPage;
    }
  } catch {}
  try {
    const savedArea = String(localStorage.getItem(STORAGE_AREA_FILTER) || "");
    if (["住戶"].includes(savedArea)) {
      state.communityAreaFilter = savedArea;
    } else {
      // 如果没有保存过，默认使用住戶
      state.communityAreaFilter = "住戶";
    }
  } catch {
    state.communityAreaFilter = "住戶";
  }

  const catalogCommunityButtons = [
    { id: "parcel", name: "包裹郵件", defaultUrl: "#community/parcel" },
    { id: "visitor", name: "訪客登記", defaultUrl: "#community/visitor" },
    { id: "residents", name: "住戶造冊", defaultUrl: "#community/residents" },
    { id: "facility", name: "設施預約", defaultUrl: "#community/facility" },
    { id: "bulletin", name: "公告系統", defaultUrl: "#community/bulletin" },
    { id: "parking", name: "綠色停車", defaultUrl: "#community/parking" },
    { id: "parking-space", name: "車位管理", defaultUrl: "#community/parking-space" },
    { id: "meter-reading", name: "抄表紀錄", defaultUrl: "#community/meter-reading" },
  ];

  const catalogResidentButtons = [
    { id: "resident-bulletin", name: "通知", defaultUrl: "#resident/resident-bulletin" },
    { id: "meter-reading", name: "抄表紀錄", defaultUrl: "number-list.html" },
  ];

  const legacyRowDButtons = [
    { name: "AI對話", icon: "photo/b01.png", url: "#" },
    { name: "郵件包裹", icon: "photo/b02.png", url: "#" },
    { name: "監視系統", icon: "photo/b03.png", url: "#" },
    { name: "財務報表", icon: "photo/b04.png", url: "#" },
    { name: "社區園地", icon: "photo/b05.png", url: "#" },
    { name: "區大直播", icon: "photo/b06.png", url: "live-meeting.html" },
    { name: "設施預約", icon: "photo/b07.png", url: "#" },
    { name: "會議記錄", icon: "photo/b08.png", url: "#" },
  ];

  const isLegacyRowDButtons = (buttons) => {
    if (!Array.isArray(buttons) || buttons.length !== legacyRowDButtons.length) return false;
    return buttons.every((b, i) => {
      const legacy = legacyRowDButtons[i];
      if (!b || String(b.name || "") !== legacy.name) return false;
      if (b.openExternal) return false;
      if (b.data) return false;
      const icon = String(b.icon || "");
      if (icon && icon !== legacy.icon) return false;
      const url = String(b.url || "").trim();
      if (legacy.url === "live-meeting.html") return !url || url === "#" || url === "live-meeting.html";
      return !url || url === "#";
    });
  };

  const defaultRowDButtons = [
    { name: "包裹郵件", icon: "photo/a01.png", url: "parcel.html" },
    { name: "訪客登記", icon: "photo/a02.png", url: "#" },
    { name: "社區園地", icon: "photo/a03.png", url: "bulletin-community.html" },
    { name: "公設預約", icon: "photo/a04.png", url: "facility.html" },
    { name: "綠色停車", icon: "photo/a05.png", url: "#" },
    { name: "抄表紀錄", icon: "photo/a06.png", url: "number-list.html" },
    { name: "財務報表", icon: "photo/a07.png", url: "bulletin-finance.html" },
    { name: "區大直播", icon: "photo/a08.png", url: "live-meeting.html" },
    { name: "會議記錄", icon: "photo/a09.png", url: "bulletin-meeting.html" },
    { name: "通知清潔", icon: "photo/a10.png", url: "clean-report.html" },
    { name: "社區活動", icon: "photo/a11.png", url: "#" },
    { name: "AI對話", icon: "photo/a12.png", url: "https://gemini.google.com/?hl=zh-TW", openExternal: true },
  ];

  const migrateRowDButtonsIfNeeded = async (communityId) => {
    const cid = String(communityId || "").trim();
    if (!cid) return { changed: false };
    const doc = await configDocRef(cid).get();
    const cfg = doc && doc.exists ? (doc.data() || {}) : {};
    const saved = cfg && Array.isArray(cfg.rowDButtons) ? cfg.rowDButtons : null;

    const defaults = defaultRowDButtons.map((b) => ({ ...b }));

    const patchInternal = (arr, idx, expectedName, expectedIcon, targetUrl) => {
      const b = arr[idx] && typeof arr[idx] === "object" ? arr[idx] : {};
      const url = String(b.url || "").trim();
      if (url && url !== "#") return false;
      const name = String(b.name || "").trim();
      const icon = String(b.icon || "").trim();
      if (name && name !== expectedName && icon && icon !== expectedIcon) return false;
      arr[idx] = { ...b, url: targetUrl };
      return true;
    };

    const patchExternal = (arr, idx, expectedName, expectedIcon, targetUrl) => {
      const b = arr[idx] && typeof arr[idx] === "object" ? arr[idx] : {};
      const url = String(b.url || "").trim();
      if (url && url !== "#") return false;
      const name = String(b.name || "").trim();
      const icon = String(b.icon || "").trim();
      if (name && name !== expectedName && icon && icon !== expectedIcon) return false;
      arr[idx] = { ...b, url: targetUrl, openExternal: true };
      return true;
    };

    const applyRules = (buttons) => {
      if (!Array.isArray(buttons) || buttons.length === 0) return { changed: true, next: defaults };
      if (isLegacyRowDButtons(buttons)) return { changed: true, next: defaults };
      if (buttons.length < defaults.length) {
        const merged = defaults.map((b) => ({ ...b }));
        buttons.forEach((b, i) => {
          if (!b || typeof b !== "object" || i >= merged.length) return;
          merged[i] = { ...merged[i], ...b };
        });
        return { changed: true, next: merged };
      }
      if (buttons.length !== defaults.length) return { changed: false, next: buttons };

      const next = buttons.map((b) => (b && typeof b === "object" ? { ...b } : {}));
      let changed = false;
      changed = patchInternal(next, 0, "包裹郵件", "photo/a01.png", "parcel.html") || changed;
      changed = patchInternal(next, 2, "社區園地", "photo/a03.png", "bulletin-community.html") || changed;
      changed = patchInternal(next, 3, "公設預約", "photo/a04.png", "facility.html") || changed;
      changed = patchInternal(next, 5, "抄表紀錄", "photo/a06.png", "number-list.html") || changed;
      changed = patchInternal(next, 6, "財務報表", "photo/a07.png", "bulletin-finance.html") || changed;
      changed = patchInternal(next, 8, "會議記錄", "photo/a09.png", "bulletin-meeting.html") || changed;
      changed = patchExternal(next, 11, "AI對話", "photo/a12.png", "https://gemini.google.com/?hl=zh-TW") || changed;
      return { changed, next };
    };

    const res = applyRules(saved);

    const LEGACY_METER_RESIDENT = "#resident/meter-reading";
    const LEGACY_METER_ADMIN = "#community/meter-reading";
    const TARGET_METER = "number-list.html";
    const meterButtons = res && Array.isArray(res.next) ? res.next : null;
    const meterRowD = meterButtons && meterButtons.length >= 6 ? meterButtons[5] : null;
    if (meterRowD && typeof meterRowD === "object") {
      const u = String(meterRowD.url || "").trim();
      if (!u || u === "#" || u === LEGACY_METER_ADMIN || u === LEGACY_METER_RESIDENT) {
        meterRowD.url = TARGET_METER;
        res.changed = true;
      }
    }

    const buttons = cfg.communityButtons && typeof cfg.communityButtons === "object" ? cfg.communityButtons : null;
    const meter = buttons && buttons["meter-reading"] && typeof buttons["meter-reading"] === "object"
      ? buttons["meter-reading"] : null;
    const meterUrl = meter ? String(meter.url || "").trim() : "";
    const ADMIN_TARGET_METER = "#community/meter-reading";
    const WRONG_METER_ADMIN = "number-list.html";
    const needMeter = !meter
      ? true
      : (meter.enabled !== false) && (!meterUrl || meterUrl === "#" || meterUrl === LEGACY_METER_RESIDENT || meterUrl === WRONG_METER_ADMIN);
    let nextCommunityButtons = null;
    if (needMeter) {
      const base = buttons && typeof buttons === "object" ? { ...buttons } : {};
      base["meter-reading"] = {
        enabled: meter && typeof meter.enabled === "boolean" ? meter.enabled : true,
        url: ADMIN_TARGET_METER
      };
      nextCommunityButtons = base;
    }

    if (!res.changed && !nextCommunityButtons) return { changed: false };

    const patch = { updatedAt: FieldValue.serverTimestamp() };
    if (res.changed) patch.rowDButtons = res.next;
    if (nextCommunityButtons) patch.communityButtons = nextCommunityButtons;

    await configDocRef(cid).set(patch, { merge: true });
    return { changed: true };
  };

  const migrateAllCommunitiesRowDButtons = async ({ force = false } = {}) => {
    let doneFlag = "";
    try {
      doneFlag = String(localStorage.getItem(STORAGE_ROW_D_RULES_MIGRATION) || "");
    } catch {}
    if (!force && doneFlag === "done") return;

    const list = Array.isArray(state.communities) ? state.communities : [];
    if (!list.length) return;

    const subEl = document.getElementById("pageSubtitle");
    if (subEl) {
      subEl.textContent = "正在更新所有社區的「社區服務」預設連結...";
      subEl.hidden = false;
      subEl.style.display = "";
      subEl.setAttribute("aria-hidden", "false");
    }

    let updated = 0;
    for (const c of list) {
      const cid = String(c && c.id ? c.id : "").trim();
      if (!cid) continue;
      try {
        const r = await migrateRowDButtonsIfNeeded(cid);
        if (r.changed) updated += 1;
      } catch {}
    }

    try {
      localStorage.setItem(STORAGE_ROW_D_RULES_MIGRATION, "done");
    } catch {}

    if (subEl) {
      subEl.textContent = updated ? `已更新「社區服務」預設連結：${updated} 個社區。` : "「社區服務」預設連結無需更新。";
      subEl.hidden = false;
      subEl.style.display = "";
      subEl.setAttribute("aria-hidden", "false");
    }
  };

  const defaultRowFButtons = [
    { name: "福利通", icon: "photo/b09.png", url: "https://info.talk.tw/", openExternal: true },
    { name: "銀髮族", icon: "photo/b10.png", url: "https://www.hpa.gov.tw/Pages/List.aspx?nodeid=39", openExternal: true },
    { name: "美食街", icon: "photo/b11.png", url: "https://www.dachu.co/node/dishes", openExternal: false },
    { name: "購物樂", icon: "photo/b12.png", url: "https://www.gomaji.com/?city=1", openExternal: true },
    { name: "聽音樂", icon: "photo/b13.png", url: "https://tradio.gov.taipei/", openExternal: true },
    { name: "影視台", icon: "photo/b14.png", url: "https://m.4gtv.tv/", openExternal: false },
    { name: "電子書", icon: "photo/b15.png", url: "https://www.pubu.com.tw/", openExternal: true },
    { name: "遊戲網", icon: "photo/b16.png", url: "https://www.pubu.com.tw/", openExternal: false },
  ];
  const defaultCommitteeButtons = [
    { name: "社區班表", icon: "photo/k01.png", url: "#", openExternal: false },
    { name: "社區公約", icon: "photo/k02.png", url: "#", openExternal: false },
    { name: "代辦事項", icon: "photo/k03.png", url: "#", openExternal: false },
    { name: "例行會議", icon: "photo/k04.png", url: "#", openExternal: false },
    { name: "工作日誌", icon: "photo/k05.png", url: "#", openExternal: false },
    { name: "督勤記錄", icon: "photo/k06.png", url: "#", openExternal: false },
    { name: "巡邏記錄", icon: "photo/k07.png", url: "admin.html#community/patrol-report/patrol", openExternal: false },
    { name: "清潔記錄", icon: "photo/k08.png", url: "admin.html#community/clean/patrol", openExternal: false },
  ];

  // AI 九宮格白色簡易圖形（以 "i:" 開頭的 token 對應內嵌 SVG，於設定預覽與 ai-service.html 一致呈現）
  const AI_GRID_SVG_ICONS = {
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.4"/><path d="M5.4 19.4c.7-3.1 3.3-4.9 6.6-4.9s5.9 1.8 6.6 4.9"/></svg>',
    car: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15.4v-2.5l1.7-4A2 2 0 0 1 7.6 7.6h8.8a2 2 0 0 1 1.9 1.3l1.7 4v2.5"/><path d="M4 15.4h16"/><circle cx="7.7" cy="16.3" r="1.3"/><circle cx="16.3" cy="16.3" r="1.3"/></svg>',
    bus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="12.5" rx="2.4"/><path d="M5 10.4h14"/><path d="M8.6 16.5v1.7M15.4 16.5v1.7"/><circle cx="8.7" cy="13.2" r=".9"/><circle cx="15.3" cy="13.2" r=".9"/></svg>',
    weather: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2.6v2.3M12 19.1v2.3M2.6 12h2.3M19.1 12h2.3M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"/></svg>',
    bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5.8 16.4h12.4a6.2 6.2 0 0 0-12.4 0z"/><path d="M12 10.2V8.9"/><circle cx="12" cy="7.3" r="1.3"/><path d="M4.4 18.9h15.2"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.2 5.6 5.7v5.2c0 4.2 2.7 7.3 6.4 8.5 3.7-1.2 6.4-4.3 6.4-8.5V5.7z"/><path d="M9.5 11.8l1.8 1.8 3.3-3.5"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.3 4.6 7v10L12 20.7 19.4 17V7z"/><path d="M4.6 7 12 10.7 19.4 7"/><path d="M12 10.7v10"/></svg>',
    megaphone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.6h3l7.4-3.2v11.2L7 14.4H4z"/><path d="M17.4 9.4a4.6 4.6 0 0 1 0 5.2"/></svg>',
    building: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 8h2M13 8h2M9 11.5h2M13 11.5h2"/><path d="M10 20v-3h4v3"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19.8s-7-4.4-7-9.3A3.8 3.8 0 0 1 12 7.7a3.8 3.8 0 0 1 7 2.8c0 4.9-7 9.3-7 9.3z"/></svg>',
  };

  // AI 客服「訪客 / 住戶」九宮格按鈕預設（action 對應 ai-service.html 的服務 id，留空則無對應服務）
  const defaultAiGridGuest = [
    { title: "訪客登記", icon: "i:user", enabled: true, action: "visitor" },
    { title: "車位查詢", icon: "i:car", enabled: true, action: "parking" },
    { title: "交通資訊", icon: "i:bus", enabled: true, action: "" },
    { title: "天氣時間", icon: "i:weather", enabled: true, action: "weather" },
    { title: "生活服務", icon: "i:bell", enabled: true, action: "" },
    { title: "值班人員", icon: "i:shield", enabled: true, action: "" },
  ];
  const defaultAiGridResident = [
    { title: "包裹郵件", icon: "i:box", enabled: true, action: "parcel" },
    { title: "車位查詢", icon: "i:car", enabled: true, action: "parking" },
    { title: "交通資訊", icon: "i:bus", enabled: true, action: "" },
    { title: "天氣時間", icon: "i:weather", enabled: true, action: "weather" },
    { title: "生活服務", icon: "i:bell", enabled: true, action: "" },
    { title: "社區公告", icon: "i:megaphone", enabled: true, action: "bulletin" },
    { title: "設施預約", icon: "i:building", enabled: true, action: "facility" },
    { title: "關懷救護", icon: "i:heart", enabled: true, action: "sos" },
    { title: "值班人員", icon: "i:shield", enabled: true, action: "" },
  ];

  function defaultConfig() {
    const toButton = (x) => ({ enabled: true, url: x.defaultUrl });
    return {
      communityButtons: Object.fromEntries(catalogCommunityButtons.map((x) => [x.id, toButton(x)])),
      residentButtons: Object.fromEntries(catalogResidentButtons.map((x) => [x.id, toButton(x)])),
      rowDButtons: defaultRowDButtons.map(b => ({ ...b })),
      rowFButtons: defaultRowFButtons.map(b => ({ ...b })),
      committeeButtons: defaultCommitteeButtons.map(b => ({ ...b })),
    };
  }

  function configKey(communityId) {
    return `${STORAGE_CONFIG}:${String(communityId || "default")}`;
  }

  function configDocRef(communityId) {
    return db.collection("communities").doc(String(communityId || "default")).collection("settings").doc("app_config");
  }

  function loadActiveCommunityId(accounts) {
    const saved = localStorage.getItem(STORAGE_ACTIVE_COMMUNITY);
    const list = accounts && Array.isArray(accounts.communities) ? accounts.communities : [];
    const first = list.find((x) => x && x.enabled)?.id || list[0]?.id || "";
    if (saved && list.some((x) => x && x.id === saved)) return saved;
    if (first) {
      localStorage.setItem(STORAGE_ACTIVE_COMMUNITY, first);
      return first;
    }
    return "default";
  }

  function setActiveCommunityId(id) {
    const v = String(id || "").trim();
    if (!v) return;
    localStorage.setItem(STORAGE_ACTIVE_COMMUNITY, v);
  }

  function loadConfig(communityId) {
    try {
      const raw = state.configByCommunityId.get(String(communityId || "default")) || null;
      const parsed = raw && typeof raw === "object" ? raw : {};
      const d = defaultConfig();
      return {
        communityButtons: { ...d.communityButtons, ...(parsed.communityButtons || {}) },
        residentButtons: { ...d.residentButtons, ...(parsed.residentButtons || {}) },
        rowDButtons: parsed.rowDButtons || d.rowDButtons,
        rowFButtons: parsed.rowFButtons || d.rowFButtons,
        committeeButtons: parsed.committeeButtons || d.committeeButtons,
      };
    } catch {
      return defaultConfig();
    }
  }

  async function saveConfig(cfg, communityId) {
    const cid = String(communityId || "default");
    await configDocRef(cid).set(
      {
        communityButtons: cfg && cfg.communityButtons ? cfg.communityButtons : {},
        residentButtons: cfg && cfg.residentButtons ? cfg.residentButtons : {},
        rowDButtons: cfg && cfg.rowDButtons ? cfg.rowDButtons : [],
        rowFButtons: cfg && cfg.rowFButtons ? cfg.rowFButtons : [],
        committeeButtons: cfg && cfg.committeeButtons ? cfg.committeeButtons : [],
        liveMeetingYoutubeUrl: cfg && cfg.liveMeetingYoutubeUrl ? cfg.liveMeetingYoutubeUrl : "",
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }

  function loadAccounts() {
    return { communities: state.communities, residents: [] };
  }

  function normalizeText(v) {
    return String(v || "").trim();
  }

  function setBusy(isBusy) {
    document.querySelectorAll("button, input, select, textarea").forEach((el) => {
      if (el.id === "btnSignOut") return;
      el.disabled = Boolean(isBusy);
    });
  }

  function setNavCurrent(page) {
    document.querySelectorAll("#nav button").forEach((b) => b.setAttribute("aria-current", b.dataset.page === page ? "page" : "false"));
  }

  function renderLinks() {
    const host = document.getElementById("content");
    host.innerHTML = "";
    const node = document.getElementById("tplLinks").content.cloneNode(true);
    host.appendChild(node);

    const accounts = loadAccounts();
    const activeCommunityId = loadActiveCommunityId(accounts);
    const activeCommunityName = accounts.communities.find((c) => c.id === activeCommunityId)?.name || activeCommunityId;
    const cfg = loadConfig(activeCommunityId);
    const renderGroup = (containerId, items, storeKey) => {
      const container = document.getElementById(containerId);
      container.innerHTML = items.map((x) => {
        const v = cfg[storeKey]?.[x.id] || { enabled: true, url: x.defaultUrl };
        return `
              <div class="link-row">
                <div class="field">
                  <label>功能</label>
                  <input type="text" value="${x.name}" readonly />
                </div>
                <div class="field">
                  <label>狀態</label>
                  <select data-link-enabled="${storeKey}:${x.id}">
                    <option value="true" ${v.enabled ? "selected" : ""}>啟用</option>
                    <option value="false" ${!v.enabled ? "selected" : ""}>停用</option>
                  </select>
                </div>
                <div class="field">
                  <label>連結</label>
                  <input type="text" value="${v.url || ""}" placeholder="${x.defaultUrl}" data-link-url="${storeKey}:${x.id}" />
                </div>
              </div>
            `;
      }).join("");
    };

    renderGroup("communityLinks", catalogCommunityButtons, "communityButtons");
    renderGroup("residentLinks", catalogResidentButtons, "residentButtons");

    document.getElementById("btnSaveLinks").addEventListener("click", async () => {
      const next = loadConfig(activeCommunityId);
      document.querySelectorAll("[data-link-enabled]").forEach((el) => {
        const [storeKey, id] = el.getAttribute("data-link-enabled").split(":");
        next[storeKey][id] = next[storeKey][id] || {};
        next[storeKey][id].enabled = el.value === "true";
      });
      document.querySelectorAll("[data-link-url]").forEach((el) => {
        const [storeKey, id] = el.getAttribute("data-link-url").split(":");
        next[storeKey][id] = next[storeKey][id] || {};
        next[storeKey][id].url = normalizeText(el.value);
      });
      setBusy(true);
      const s = document.getElementById("linksStatus");
      try {
        await saveConfig(next, activeCommunityId);
        s.textContent = `已儲存設定（社區：${activeCommunityName}）。`;
        s.classList.remove("error");
      } catch {
        s.textContent = "儲存失敗，請稍後再試。";
        s.classList.add("error");
      } finally {
        setBusy(false);
      }
    });
  }

  // ---------------- 功能分頁（子分頁：電視／音樂／廣播／影片） ----------------
  const FEATURES_TABS = {
    tv: { label: "電視", itemLabel: "頻道", storeKey: "liveTvChannels", page: "livetv.html" },
    music: { label: "音樂", itemLabel: "頻道", storeKey: "liveMusicChannels", page: "livemusic.html" },
    broadcast: { label: "廣播", itemLabel: "頻道", storeKey: "liveBroadcastChannels", page: "broadcasttv.html" },
    video: { label: "影片", itemLabel: "影片", storeKey: "liveVideoChannels", page: "videotv.html" },
  };
  const FEATURES_TAB_ORDER = ["tv", "music", "broadcast", "video"];
  // 四個社區播放頁不分社區／帳號，所有帳號看到的內容統一一樣：
  // 頻道設定一律讀寫這份固定文件（= A001「西北保全」的 app_config，內含既有頻道資料）。
  const FEATURES_GLOBAL_CID = "oOo7WB8YSRo8FGcebLg6";

  let featuresActiveTab = "tv";
  let featuresChannels = [];
  let featuresEditingId = "";

  function featuresTabConfig(tabId) {
    return FEATURES_TABS[String(tabId || "")] || FEATURES_TABS.tv;
  }

  function setActiveFeaturesTab(tabId) {
    const next = FEATURES_TABS[String(tabId || "")] ? String(tabId || "") : "tv";
    featuresActiveTab = next;
    // 子分頁按鈕置於頂部列（#areaFilter，樣式同 filter-btn）
    document.querySelectorAll("[data-features-tab]").forEach((b) => {
      const on = String(b.getAttribute("data-features-tab") || "") === next;
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.classList.toggle("active", on);
    });
    // 四個子分頁共用同一份表單與清單，切換時重新載入對應資料
    if (state.currentPage === "features") loadFeaturesTab();
  }

  function featureItemId() {
    return "ft_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function featureYoutubeId(url) {
    const u = String(url || "").trim();
    if (!u) return "";
    const m = u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/|live\/))([A-Za-z0-9_-]{6,})/);
    if (m && m[1]) return m[1];
    return "";
  }

  function normalizeLiveChannels(raw) {
    const list = Array.isArray(raw) ? raw : [];
    return list
      .map((it) => ({
        id: String(it && it.id ? it.id : featureItemId()),
        order: String(it && it.order != null ? it.order : "").trim(),
        name: String(it && it.name != null ? it.name : "").trim(),
        image: String(it && it.image ? it.image : ""),
        youtubeUrl: String(it && it.youtubeUrl ? it.youtubeUrl : "").trim(),
      }))
      .filter((it) => it.order || it.name || it.image || it.youtubeUrl);
  }

  function liveChannelOrderRank(order) {
    const match = String(order == null ? "" : order).match(/\d+(?:\.\d+)?/);
    const rank = match ? Number(match[0]) : Number.POSITIVE_INFINITY;
    return Number.isFinite(rank) ? rank : Number.POSITIVE_INFINITY;
  }

  function sortLiveChannels(list) {
    return (Array.isArray(list) ? list.slice() : []).sort((a, b) => {
      const av = liveChannelOrderRank(a && a.order);
      const bv = liveChannelOrderRank(b && b.order);
      if (av !== bv) return av - bv;
      return String(a.name || "").localeCompare(String(b.name || ""), "zh-Hant");
    });
  }

  function loadLiveChannels(storeKey, communityId) {
    const cid = String(communityId || "default");
    const key = String(storeKey || "liveTvChannels");
    let raw = null;
    try {
      raw = state.configByCommunityId.get(cid) || null;
    } catch {}
    return sortLiveChannels(normalizeLiveChannels(raw && raw[key]));
  }

  async function saveLiveChannels(storeKey, channels, communityId) {
    const cid = String(communityId || "default");
    const key = String(storeKey || "liveTvChannels");
    await configDocRef(cid).set(
      { [key]: channels, updatedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
    try {
      const prev = state.configByCommunityId.get(cid) || {};
      state.configByCommunityId.set(cid, { ...prev, [key]: channels });
    } catch {}
  }

  const featureFileToDataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read-failed"));
    reader.onload = () => {
      const raw = String(reader.result || "");
      const img = new Image();
      img.onerror = () => reject(new Error("image-decode-failed"));
      img.onload = () => {
        const srcW = img.naturalWidth || 0;
        const srcH = img.naturalHeight || 0;
        if (!srcW || !srcH) {
          reject(new Error("bad-image"));
          return;
        }
        // GIF 動畫檔過大，一律與其他格式相同：縮圖後重新編碼為靜態圖（不保留動畫）
        const maxEdge = 360;
        let targetW = srcW;
        let targetH = srcH;
        if (srcW > maxEdge || srcH > maxEdge) {
          const scale = Math.min(maxEdge / srcW, maxEdge / srcH);
          targetW = Math.max(1, Math.round(srcW * scale));
          targetH = Math.max(1, Math.round(srcH * scale));
        }
        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("no-canvas"));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const isPng = /image\/png/i.test(String((file && file.type) || ""));
        let out = isPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.82);
        if (out.length > 220 * 1024) out = canvas.toDataURL("image/jpeg", 0.62);
        if (out.length > 360 * 1024) out = canvas.toDataURL("image/jpeg", 0.45);
        resolve(out);
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
  });

  function setFeaturesStatus(text, isError) {
    const el = document.getElementById("featuresStatus");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("error", !!isError);
  }

  function renderFeaturesList() {
    const listEl = document.getElementById("featList");
    if (!listEl) return;
    const tab = featuresTabConfig(featuresActiveTab);
    const items = sortLiveChannels(featuresChannels);
    if (!items.length) {
      listEl.innerHTML = `<div class="tv-empty">尚未新增${tab.itemLabel}，請由上方表單新增。</div>`;
      return;
    }
    listEl.innerHTML = items
      .map((it) => `
        <div class="tv-item" data-feat-id="${escapeHtml(it.id)}">
          <div class="tv-thumb">${
            it.image
              ? `<img src="${escapeHtml(it.image)}" alt="${escapeHtml(it.name)}" />`
              : '<span class="tv-thumb-ph">無圖</span>'
          }</div>
          <div class="tv-meta">
            <div class="tv-name">${it.order ? `<span class="tv-order">${escapeHtml(it.order)}</span>` : ""}${escapeHtml(it.name || `（未命名${tab.itemLabel}）`)}</div>
            <div class="tv-url">${escapeHtml(it.youtubeUrl || "未設定網址")}</div>
          </div>
          <div class="tv-actions">
            <button class="btn" type="button" data-feat-edit="${escapeHtml(it.id)}">編輯</button>
            <button class="btn" type="button" data-feat-del="${escapeHtml(it.id)}">刪除</button>
          </div>
        </div>
      `)
      .join("");
  }

  function resetFeaturesForm() {
    featuresEditingId = "";
    const tab = featuresTabConfig(featuresActiveTab);
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v;
    };
    setVal("featOrder", "");
    setVal("featName", "");
    setVal("featYoutube", "");
    const fileEl = document.getElementById("featImage");
    if (fileEl) fileEl.value = "";
    const addBtn = document.getElementById("btnFeatAdd");
    if (addBtn) addBtn.textContent = `新增${tab.itemLabel}`;
    const cancelBtn = document.getElementById("btnFeatCancel");
    if (cancelBtn) cancelBtn.hidden = true;
  }

  function fillFeaturesForm(ch) {
    featuresEditingId = ch.id;
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v;
    };
    setVal("featOrder", ch.order || "");
    setVal("featName", ch.name || "");
    setVal("featYoutube", ch.youtubeUrl || "");
    const fileEl = document.getElementById("featImage");
    if (fileEl) fileEl.value = "";
    const tab = featuresTabConfig(featuresActiveTab);
    const addBtn = document.getElementById("btnFeatAdd");
    if (addBtn) addBtn.textContent = `更新${tab.itemLabel}`;
    const cancelBtn = document.getElementById("btnFeatCancel");
    if (cancelBtn) cancelBtn.hidden = false;
  }

  function loadFeaturesTab() {
    const tab = featuresTabConfig(featuresActiveTab);
    featuresChannels = loadLiveChannels(tab.storeKey, FEATURES_GLOBAL_CID);
    const previewLink = document.getElementById("featPreviewLink");
    if (previewLink) {
      previewLink.href = tab.page;
      previewLink.textContent = `預覽${tab.label}頁`;
    }
    const tabNameEl = document.getElementById("featTabName");
    if (tabNameEl) tabNameEl.textContent = tab.label;
    renderFeaturesList();
    resetFeaturesForm();
    setFeaturesStatus("");
  }

  function refreshFeaturesIfActive() {
    if (state.currentPage !== "features") return;
    if (!document.getElementById("featList")) return;
    const tab = featuresTabConfig(featuresActiveTab);
    featuresChannels = loadLiveChannels(tab.storeKey, FEATURES_GLOBAL_CID);
    renderFeaturesList();
  }

  function bindFeaturesHandlers() {
    const cid = FEATURES_GLOBAL_CID;
    const addBtn = document.getElementById("btnFeatAdd");
    const cancelBtn = document.getElementById("btnFeatCancel");
    const listEl = document.getElementById("featList");

    if (addBtn) {
      addBtn.addEventListener("click", async () => {
        const tab = featuresTabConfig(featuresActiveTab);
        const order = normalizeText((document.getElementById("featOrder") || {}).value || "");
        const name = normalizeText((document.getElementById("featName") || {}).value || "");
        const ytUrl = normalizeText((document.getElementById("featYoutube") || {}).value || "");
        const fileEl = document.getElementById("featImage");
        const file = fileEl && fileEl.files ? fileEl.files[0] : null;

        if (!order && !name) {
          setFeaturesStatus("請至少填寫「編號」或「名稱」。", true);
          return;
        }
        if (ytUrl && !featureYoutubeId(ytUrl)) {
          setFeaturesStatus("YouTube 網址無法辨識，請確認格式（例：https://www.youtube.com/watch?v=xxxx）。", true);
          return;
        }
        if (file && !/^image\/(png|jpeg|gif)$/i.test(String(file.type || ""))) {
          setFeaturesStatus("圖片僅支援 PNG／JPG／GIF。", true);
          return;
        }

        setBusy(true);
        try {
          let image = "";
          if (featuresEditingId) {
            const prev = featuresChannels.find((x) => x.id === featuresEditingId);
            image = prev ? prev.image : "";
          }
          if (file) image = await featureFileToDataUrl(file);

          let next = featuresChannels.slice();
          if (featuresEditingId) {
            const idx = next.findIndex((x) => x.id === featuresEditingId);
            if (idx >= 0) {
              next[idx] = { ...next[idx], order, name, youtubeUrl: ytUrl, image };
            }
          } else {
            next.push({ id: featureItemId(), order, name, youtubeUrl: ytUrl, image });
          }
          next = sortLiveChannels(next);
          if (JSON.stringify(next).length > 900 * 1024) {
            setFeaturesStatus("圖片總容量過大，請改用較小的圖片後再儲存。", true);
            return;
          }

          featuresChannels = next;
          await saveLiveChannels(tab.storeKey, featuresChannels, cid);
          renderFeaturesList();
          resetFeaturesForm();
          setFeaturesStatus("已儲存設定。");
        } catch {
          setFeaturesStatus("儲存失敗，請稍後再試。", true);
        } finally {
          setBusy(false);
        }
      });
    }

    if (cancelBtn) {
      cancelBtn.addEventListener("click", () => {
        resetFeaturesForm();
        setFeaturesStatus("");
      });
    }

    if (listEl && !listEl._boundFeat) {
      listEl._boundFeat = true;
      listEl.addEventListener("click", async (e) => {
        const target = e.target;
        if (!target || !target.closest) return;
        const tab = featuresTabConfig(featuresActiveTab);
        const editBtn = target.closest("[data-feat-edit]");
        if (editBtn) {
          const id = editBtn.getAttribute("data-feat-edit");
          const ch = featuresChannels.find((x) => x.id === id);
          if (ch) {
            fillFeaturesForm(ch);
            setFeaturesStatus("編輯中，修改後按「更新」。");
          }
          return;
        }
        const delBtn = target.closest("[data-feat-del]");
        if (delBtn) {
          const id = delBtn.getAttribute("data-feat-del");
          const ch = featuresChannels.find((x) => x.id === id);
          const label = ch && ch.name ? ch.name : `此${tab.itemLabel}`;
          if (!window.confirm(`確定要刪除「${label}」嗎？`)) return;
          setBusy(true);
          try {
            featuresChannels = featuresChannels.filter((x) => x.id !== id);
            await saveLiveChannels(tab.storeKey, featuresChannels, cid);
            if (featuresEditingId === id) resetFeaturesForm();
            renderFeaturesList();
            setFeaturesStatus("已刪除。");
          } catch {
            setFeaturesStatus("刪除失敗，請稍後再試。", true);
          } finally {
            setBusy(false);
          }
        }
      });
    }
  }

  function renderFeatures() {
    const host = document.getElementById("content");
    host.innerHTML = "";
    const node = document.getElementById("tplFeatures").content.cloneNode(true);
    host.appendChild(node);
    bindFeaturesHandlers();
    loadFeaturesTab();
  }


  function renderAccounts() {
    const host = document.getElementById("content");
    host.innerHTML = "";
    const node = document.getElementById("tplAccounts").content.cloneNode(true);
    host.appendChild(node);

    const communitySelect = document.getElementById("r_community");
    const accountsCommunityField = document.getElementById("field_accounts_community");
    const statusEl = document.getElementById("acctStatus");
    const addBtn = document.getElementById("btnAddResident");
    const permBtnInit = document.getElementById("btnWorkerTabPerm");
    if (permBtnInit) {
      const v0 = normalizeAccountRoleView(state.accountsRoleView) || "resident";
      permBtnInit.hidden = !(v0 === "worker" || v0 === "company");
    }
    const modal = document.getElementById("residentModal");
    const modalTitleEl = document.getElementById("residentModalTitle");
    const modalRoleNameEl = document.getElementById("residentRoleName");
    const form = document.getElementById("residentModalForm");
    const submitBtn = document.getElementById("btnSubmitResidentModal");
    const modalStatus = document.getElementById("residentModalStatus");
    const inputCategory = document.getElementById("modal_r_category");
    const fieldCategory = document.getElementById("field_r_category");
    const inputRole = document.getElementById("modal_r_role");
    const fieldRole = document.getElementById("field_r_role");
    const inputCommunity = document.getElementById("modal_r_community");
    const communitiesWrap = document.getElementById("modal_r_communities");
    const inputUnit = document.getElementById("modal_r_unit");
    const inputName = document.getElementById("modal_r_name");
    const inputEmail = document.getElementById("modal_r_email");
    const inputPhone = document.getElementById("modal_r_phone");
    const inputPassword = document.getElementById("modal_r_password");
    const inputAddress = document.getElementById("modal_r_address");
    const inputEnabled = document.getElementById("modal_r_enabled");
    const unitMatchBadge = document.getElementById("unitMatchBadge");
    const avatarUploader = document.getElementById("residentAvatarUploader");
    const avatarInput = document.getElementById("residentAvatarInput");
    const avatarPreview = document.getElementById("residentAvatarPreview");
    const avatarPlaceholder = document.getElementById("residentAvatarPlaceholder");
    const rolesWrap = document.getElementById("modal_r_roles");
    const roleOtherChk = document.getElementById("modal_r_role_other_chk");
    const roleOtherText = document.getElementById("modal_r_role_other_text");
    const fieldCommunity = document.getElementById("field_r_community");
    const fieldUnit = document.getElementById("field_r_unit");
    const fieldRoles = document.getElementById("field_r_roles");
    const fieldAddress = document.getElementById("field_r_address");
    const fieldCommunityPermissions = document.getElementById("field_r_community_permissions");
    const communityPermissionsGridEl = document.getElementById("communityPermissionsGrid");
    let _communityPermissionsState = defaultCommunityPermissionsFor("管理員");
    let _communityEnabledSet = null;
    const cancelBtn = document.getElementById("btnCancelResidentModal");
    const closeBtn = document.getElementById("btnCloseResidentModal");
    const backdrop = modal ? modal.querySelector("[data-modal-close]") : null;
    let detachKeydown = () => {};
    let unitTouched = false;
    let avatarFile = null;
    let avatarPreviewData = "";
    let editUserId = "";
    let modalRoleView = "resident";
    let forceCreateUser = false;

    const getCommunityOptions = () => {
      const list = state.communities || [];
      return list;
    };

    const getSelectedCommunityIds = () => {
      if (!communitiesWrap) return [];
      const picked = [];
      communitiesWrap.querySelectorAll("input[type=\"checkbox\"][data-community-id]").forEach((el) => {
        if (!el.checked) return;
        const id = String(el.getAttribute("data-community-id") || "").trim();
        if (id) picked.push(id);
      });
      return picked;
    };

    const setSelectedCommunityIds = (ids) => {
      const set = new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || "").trim()).filter(Boolean));
      if (!communitiesWrap) return;
      communitiesWrap.querySelectorAll("input[type=\"checkbox\"][data-community-id]").forEach((el) => {
        const id = String(el.getAttribute("data-community-id") || "").trim();
        el.checked = set.has(id);
      });
    };

    const resolveUnits = () => {
      const cid = normalizeText(inputCommunity ? inputCommunity.value : "") || normalizeText(communitySelect.value || "");
      const c = (state.communities || []).find((x) => String(x?.id || "") === String(cid || ""));
      return c && Array.isArray(c.units) ? c.units : [];
    };

    const updateUnitMatch = () => {
      if (!unitMatchBadge || !inputUnit) return;
      if (!unitTouched) {
        unitMatchBadge.classList.remove("show");
        unitMatchBadge.hidden = true;
        unitMatchBadge.style.display = "none";
        return;
      }
      const unit = normalizeText(inputUnit.value);
      const units = resolveUnits();
      const ok = Boolean(unit) && units.some((x) => {
        const uid = (typeof x === "object" && x !== null) ? String(x.id || "") : String(x || "");
        return uid.trim().toLowerCase() === unit.toLowerCase();
      });
      unitMatchBadge.hidden = !ok;
      unitMatchBadge.classList.toggle("show", ok);
      unitMatchBadge.style.display = ok ? "inline-flex" : "none";
    };

    const readResidentRoles = () => {
      const picked = new Set();
      if (rolesWrap) {
        rolesWrap.querySelectorAll("input[type=\"checkbox\"]").forEach((el) => {
          if (el.checked) picked.add(String(el.value || ""));
        });
      }
      const otherEnabled = roleOtherChk && roleOtherChk.checked;
      const otherText = normalizeText(roleOtherText ? roleOtherText.value : "");
      const roles = Array.from(picked).filter(Boolean);
      const extra = otherEnabled ? otherText : "";
      return { roles, extra };
    };

    const syncOtherRoleInput = () => {
      if (!roleOtherText || !roleOtherChk) return;
      roleOtherText.hidden = !roleOtherChk.checked;
      if (!roleOtherChk.checked) roleOtherText.value = "";
    };

    const sha256Hex = async (text) => {
      const v = String(text || "");
      const cryptoObj = window.crypto && window.crypto.subtle ? window.crypto : null;
      if (!cryptoObj) return "";
      const data = new TextEncoder().encode(v);
      const hashBuf = await cryptoObj.subtle.digest("SHA-256", data);
      const bytes = Array.from(new Uint8Array(hashBuf));
      return bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
    };

    const normalizePhoneDigits = (input) => {
      const raw = String(input || "").trim();
      let digits = raw.replace(/\D/g, "");
      if (!digits) return "";
      if (digits.startsWith("886") && digits.length === 12) digits = `0${digits.slice(3)}`;
      return digits;
    };

    const getSecondaryAuth = () => {
      const fb = window.firebase;
      if (!fb || !firebaseConfig) return null;
      try {
        return fb.app("nwapp-secondary").auth();
      } catch {
        try {
          return fb.initializeApp(firebaseConfig, "nwapp-secondary").auth();
        } catch {
          return null;
        }
      }
    };

    const createAuthUser = async (email, password) => {
      const a = getSecondaryAuth();
      if (!a) throw new Error("no-secondary-auth");
      const cred = await a.createUserWithEmailAndPassword(String(email || ""), String(password || ""));
      const u = cred && cred.user ? cred.user : null;
      const uid = u && u.uid ? String(u.uid) : "";
      if (!uid) throw new Error("no-uid");
      return { uid, auth: a, user: u };
    };

    const upsertUserLookup = async ({ phoneNormalized, email, phone, uid, community, communityCode, role }) => {
      const key = normalizePhoneDigits(phoneNormalized);
      if (!key) return;
      await db.collection("user_lookup").doc(key).set(
        {
          uid: String(uid || ""),
          email: String(email || ""),
          phone: String(phone || ""),
          phoneNormalized: key,
          community: String(community || ""),
          communityCode: String(communityCode || ""),
          role: String(role || ""),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    };

    const setAvatarPreview = (dataUrl) => {
      avatarPreviewData = String(dataUrl || "");
      if (avatarPreview) {
        avatarPreview.src = avatarPreviewData || "";
        avatarPreview.style.display = avatarPreviewData ? "block" : "none";
      }
      if (avatarPlaceholder) avatarPlaceholder.style.display = avatarPreviewData ? "none" : "block";
    };

    const fileToAvatarDataUrl = (file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("read-failed"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("image-decode-failed"));
        img.onload = () => {
          const target = 360;
          const srcW = img.naturalWidth || 0;
          const srcH = img.naturalHeight || 0;
          if (!srcW || !srcH) {
            reject(new Error("bad-image"));
            return;
          }
          const side = Math.min(srcW, srcH);
          const sx = Math.round((srcW - side) / 2);
          const sy = Math.round((srcH - side) / 2);
          const canvas = document.createElement("canvas");
          canvas.width = target;
          canvas.height = target;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            reject(new Error("no-canvas"));
            return;
          }
          ctx.drawImage(img, sx, sy, side, side, 0, 0, target, target);
          resolve(canvas.toDataURL("image/png"));
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });

    const setOptions = () => {
      const list = getCommunityOptions();
      const sorted = (list || []).slice().sort((a, b) => {
        const ka = String(a.username || "").trim().toLowerCase();
        const kb = String(b.username || "").trim().toLowerCase();
        const byCode = ka.localeCompare(kb, "en", { numeric: true, sensitivity: "base" });
        if (byCode !== 0) return byCode;
        return String(a.name || "").localeCompare(String(b.name || ""), "zh-TW", { numeric: true, sensitivity: "base" });
      });
      
      // For main community select (always show "全部" as default)
      const html = 
        `<option value="" selected>全部</option>` + 
        sorted.map((c) => `<option value="${c.id}">${c.name || c.id}</option>`).join("");
      communitySelect.innerHTML = html;
      
      // For modal community select (without default option)
      if (inputCommunity) {
        const modalHtml = sorted.map((c) => `<option value="${c.id}">${c.name || c.id}</option>`).join("");
        inputCommunity.innerHTML = modalHtml;
      }

      if (communitiesWrap) {
        communitiesWrap.innerHTML = sorted.map((c) => {
          const name = String(c.name || c.id || "");
          const code = String(c.username || "");
          const label = code ? `${name}（${code}）` : name;
          return `<label class="check"><input type="checkbox" data-community-id="${c.id}" />${label}</label>`;
        }).join("");
      }
      
      return list;
    };

    const optionList = setOptions();
    // Always default to "全部" (empty string)
    communitySelect.value = "";

    let currentUsers = [];

    const matchesRole = (docRole, view) => {
      const currentView = normalizeAccountRoleView(view) || "resident";
      const storedView = storedRoleValueToView(docRole);
      if (!String(docRole || "").trim()) return currentView === "resident";
      return storedView === currentView;
    };

    const applyModalMode = (view) => {
      modalRoleView = normalizeAccountRoleView(view) || "resident";
      const isResident = modalRoleView === "resident";
      const isAdmin = modalRoleView === "admin";
      const isCommunityLike = COMMUNITY_LIKE_ROLE_VIEWS.has(modalRoleView);
      const showPerms = modalRoleView === "community";
      const setFieldVisible = (el, visible) => {
        if (!el) return;
        el.hidden = !visible;
        el.style.display = visible ? "" : "none";
      };
      setFieldVisible(fieldCategory, !isAdmin);
      setFieldVisible(fieldRole, !isAdmin);
      if (inputRole) {
        const hasOpt = Array.prototype.some.call(inputRole.options, (o) => o.value === modalRoleView);
        inputRole.value = hasOpt ? modalRoleView : "resident";
      }
      setFieldVisible(fieldCommunity, isResident || isCommunityLike);
      setFieldVisible(fieldUnit, isResident);
      setFieldVisible(fieldRoles, isResident);
      setFieldVisible(fieldAddress, isResident);
      setFieldVisible(fieldCommunityPermissions, showPerms);

      if (inputCategory) inputCategory.required = !isAdmin;
      if (inputCommunity) inputCommunity.required = Boolean(isResident);
      if (inputCommunity) inputCommunity.hidden = !isResident;
      if (inputCommunity) inputCommunity.style.display = isResident ? "" : "none";
      if (communitiesWrap) communitiesWrap.hidden = !isCommunityLike;
      if (communitiesWrap) communitiesWrap.style.display = isCommunityLike ? "" : "none";
      if (inputUnit) inputUnit.required = Boolean(isResident);
      if (unitMatchBadge) {
        unitMatchBadge.hidden = true;
        unitMatchBadge.classList.remove("show");
        unitMatchBadge.style.display = "none";
      }
      if (inputCategory) {
        if (modalRoleView === "community") {
          inputCategory.innerHTML = `
            <option value="管理員" selected>管理員</option>
            <option value="總幹事">總幹事</option>
            <option value="秘書">秘書</option>
            <option value="保全">保全</option>
          `.trim();
        } else if (modalRoleView === "worker") {
          inputCategory.innerHTML = WORK_ROLE_CATEGORIES
            .map((c) => `<option value="${c}"${c === "清潔" ? " selected" : ""}>${c}</option>`)
            .join("");
        } else if (modalRoleView === "company") {
          inputCategory.innerHTML = `<option value="" selected>請選擇類別</option>` +
            COMPANY_ROLE_CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join("");
        } else if (isCommunityLike) {
          inputCategory.innerHTML = `
            <option value="管理員" selected>管理員</option>
            <option value="操作員">操作員</option>
          `.trim();
        } else {
          inputCategory.innerHTML = `
            <option value="住戶" selected>住戶</option>
            <option value="委員">委員</option>
          `.trim();
        }
      }
      if (modalRoleNameEl) {
        modalRoleNameEl.textContent = getAccountRoleLabel(modalRoleView);
      }
    };

    if (inputRole) {
      inputRole.addEventListener("change", () => {
        const next = normalizeAccountRoleView(inputRole.value);
        if (next && next !== modalRoleView) applyModalMode(next);
      });
    }

    const avatarHtml = (u) => {
      const dataUrl = u && u.avatarDataUrl ? String(u.avatarDataUrl || "") : "";
      const name = String(u && (u.username || u.name) ? (u.username || u.name) : "U");
      const initial = name.trim().slice(0, 1).toUpperCase() || "U";
      const category = String(u && u.category ? u.category : "").trim();
      const isCommittee = category === "委員" || category.includes("委員");
      const crown = isCommittee ? `
        <span class="avatar-crown" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4.25 9.25 8.5 13.5 12 8.75 15.5 13.5 19.75 9.25 18 18H6l-1.75-8.75Z" fill="currentColor"/>
            <path d="M6 18h12l-.6 3H6.6L6 18Z" fill="currentColor"/>
          </svg>
        </span>
      `.trim() : "";
      const base = dataUrl ? `<img src="${dataUrl}" alt="">` : `<div class="fallback">${initial}</div>`;
      return `${base}${crown}`;
    };

    const renderUserList = () => {
      const view = normalizeAccountRoleView(state.accountsRoleView) || "resident";
      const permBtn = document.getElementById("btnWorkerTabPerm");
      if (permBtn) permBtn.hidden = !(view === "worker" || view === "company");
      const activeId = communitySelect.value || "";
      const rList = document.getElementById("residentList");
      const fEl = document.getElementById("residentFilters");

      // 搜尋框：綁定輸入事件並保留目前關鍵字
      const searchEl = document.getElementById("r_search");
      if (searchEl) {
        const cur = String(state.search || "");
        if (searchEl.value !== cur) searchEl.value = cur;
        searchEl.oninput = () => {
          state.search = searchEl.value;
          renderUserList();
        };
      }

      let list = [];
      if (view === "admin") {
        list = currentUsers || [];
      } else if (activeId !== "") {
        // 如果選了特定社區，只顯示該社區
        list = (currentUsers || []).filter((r) => {
          const cid = String(r.communityId || "");
          const cids = Array.isArray(r.communityIds) ? r.communityIds : [];
          if (cid && cid === String(activeId)) return true;
          return cids.some((x) => String(x || "") === String(activeId));
        });
      } else {
        // 沒選特定社區，顯示所有帳號
        list = currentUsers || [];
      }

      // 同一登入帳號（Email／帳號）僅顯示一筆：Firebase Auth 已保證 Email 唯一，
      // 若 Firestore 存在多筆相同 Email 的文件（歷史重複建立），只保留第一筆。
      const seenAccountKeys = new Set();
      list = list.filter((r) => {
        const emailKey = String(r.email || "").trim().toLowerCase();
        const usernameKey = String(r.username || "").trim().toLowerCase();
        const phoneKey = String(r.phone || "").trim();
        const key = emailKey || usernameKey || phoneKey || String(r.id || "");
        if (seenAccountKeys.has(key)) return false;
        seenAccountKeys.add(key);
        return true;
      });

      // 排除「幽靈帳號」：未歸屬任何有效社區（community／communityIds 皆空，或僅為 default）的帳號
      if (view !== "admin") {
        const validCid = (v) => {
          const s = String(v || "").trim();
          return Boolean(s) && s !== "default";
        };
        list = list.filter((r) => {
          const cids = Array.isArray(r.communityIds) ? r.communityIds : [];
          return validCid(r.communityId) || cids.some(validCid);
        });
      }

      // 關鍵字搜尋：比對姓名、戶號、Email、手機、帳號、地址、職務類別與所屬社區名稱
      const kw = String(state.search || "").trim().toLowerCase();
      if (kw) {
        const communityNameOf = (r) => {
          const ids = [r.communityId, ...(Array.isArray(r.communityIds) ? r.communityIds : [])]
            .map((x) => String(x || "").trim())
            .filter(Boolean);
          return ids.some((id) => {
            const c = (state.communities || []).find((x) => String((x && x.id) || "") === id);
            return c ? String(c.name || "").toLowerCase().includes(kw) : false;
          });
        };
        list = list.filter((r) => {
          const hay = [
            r.name, r.unit, r.email, r.phone, r.username, r.address, r.category, r.residentRoleOther,
            Array.isArray(r.communityCodes) ? r.communityCodes.join(" ") : "",
          ].map((x) => String(x || "").toLowerCase()).join(" ");
          return hay.includes(kw) || communityNameOf(r);
        });
      }

      const title = getAccountRoleLabel(view);
      const communityCatOptions = view === "worker"
        ? ["__all__", ...WORK_ROLE_CATEGORIES]
        : view === "company"
          ? ["__all__", ...COMPANY_ROLE_CATEGORIES]
          : ["__all__", "管理員", "總幹事", "秘書", "保全"];
      const residentCatOptions = ["__all__", "住戶", "委員"];
      const showFilterDiv = Boolean(fEl);
      if (showFilterDiv) {
        if (view === "community" || view === "worker" || view === "company") {
          const counts = new Map();
          communityCatOptions.forEach((c) => counts.set(c, 0));
          list.forEach((r) => {
            const cat = String(r.category || "").trim();
            if (communityCatOptions.indexOf(cat) !== -1) counts.set(cat, (counts.get(cat) || 0) + 1);
          });
          counts.set("__all__", list.length);
          const current = String(state.categoryFilter || "__all__").trim();
          const hasValue = communityCatOptions.indexOf(current) !== -1 ? current : "__all__";
          state.categoryFilter = hasValue;
          fEl.style.display = "flex";
          fEl.innerHTML = communityCatOptions.map((c) => {
            const label = c === "__all__" ? "全部" : c;
            const active = hasValue === c;
            const count = counts.get(c) || 0;
            return `
              <button class="btn btn-sm ${active ? "btn-primary" : "btn-ghost"}" type="button" data-cat-filter="${c}" style="display:inline-flex;align-items:center;gap:6px;">
                ${label}
                <span style="min-width:20px;height:18px;border-radius:999px;padding:0 6px;background:${active ? "rgba(255,255,255,.25)" : "rgba(17,24,39,.06)"};color:${active ? "#fff" : "#374151"};font-size:11px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;">${count}</span>
              </button>
            `.trim();
          }).join("");
        } else if (view === "resident") {
          const counts = new Map();
          residentCatOptions.forEach((c) => counts.set(c, 0));
          list.forEach((r) => {
            const cat = String(r.category || r.residentCategory || "").trim() || "住戶";
            if (residentCatOptions.indexOf(cat) !== -1) counts.set(cat, (counts.get(cat) || 0) + 1);
            else counts.set("住戶", (counts.get("住戶") || 0) + 1);
          });
          counts.set("__all__", list.length);
          const current = String(state.categoryFilter || "__all__").trim();
          const hasValue = residentCatOptions.indexOf(current) !== -1 ? current : "__all__";
          state.categoryFilter = hasValue;
          fEl.style.display = "flex";
          fEl.innerHTML = residentCatOptions.map((c) => {
            const label = c === "__all__" ? "全部" : c;
            const active = hasValue === c;
            const count = counts.get(c) || 0;
            return `
              <button class="btn btn-sm ${active ? "btn-primary" : "btn-ghost"}" type="button" data-cat-filter="${c}" style="display:inline-flex;align-items:center;gap:6px;">
                ${label}
                <span style="min-width:20px;height:18px;border-radius:999px;padding:0 6px;background:${active ? "rgba(255,255,255,.25)" : "rgba(17,24,39,.06)"};color:${active ? "#fff" : "#374151"};font-size:11px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;">${count}</span>
              </button>
            `.trim();
          }).join("");
        } else {
          state.categoryFilter = "__all__";
          fEl.style.display = "none";
          fEl.innerHTML = "";
        }
      }

      if (showFilterDiv && (view === "community" || view === "resident" || view === "worker" || view === "company")) {
        const catFilter = String(state.categoryFilter || "__all__").trim();
        if (catFilter !== "__all__") {
          list = list.filter((r) => {
            const rc = String(r.category || r.residentCategory || "").trim();
            if (view === "community") return rc === catFilter;
            return rc === catFilter || (catFilter === "住戶" && (!rc || rc === "住戶"));
          });
        }
      }
      
      // 建立社区ID到名称的映射
      const communityMap = new Map();
      const communityCodeMap = new Map();
      (state.communities || []).forEach(c => {
        communityMap.set(String(c.id), String(c.name || c.id));
        communityCodeMap.set(String(c.id), String(c.username || ""));
      });
      
      rList.innerHTML = list.map((r) => {
        const unitText = String(r.unit || "").trim();
        const sub = view === "resident" && unitText ? `<div class="account-sub">${unitText}</div>` : "";
        const cids = Array.isArray(r.communityIds) ? r.communityIds : [];
        const firstId = String(r.communityId || (cids[0] || "")).trim();
        const firstName = firstId ? (communityMap.get(firstId) || "") : "";
        const extraCount = cids.length > 1 ? (cids.length - 1) : 0;
        const communityDisplay = firstName ? `<span class="tag">${firstName}${extraCount ? ` +${extraCount}` : ""}</span>` : "";
        const catRaw = String(r.category || "").trim();
        const catLabel = (view === "community" || view === "worker" || view === "company") ? catRaw : (view === "resident" ? catRaw : "");
        const catTag = catLabel ? `<span class="tag">${catLabel}</span>` : "";
        const emailText = String(r.email || "").trim() || "—";
        const phoneText = String(r.phone || "").trim() || "—";
        const pwPlain = String(r.passwordPlain || "").trim();
        const codes = Array.isArray(r.communityCodes) ? r.communityCodes : [];
        const primaryCode = String(codes[0] || "").trim() || String(communityCodeMap.get(firstId) || "").trim();
        const passwordDisplay = pwPlain ? pwPlain : "------";
        const passwordHint = "";
        const viewRole = normalizeAccountRoleView(state.accountsRoleView) || "resident";
        const showSettingsBtn = viewRole === "community" && !r.readOnly;
        const settingsBtnHtml = showSettingsBtn ? `
                <button class="icon-btn" type="button" data-page-access="${r.id}" aria-label="頁面切換設定" title="頁面切換設定">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" stroke="currentColor" stroke-width="1.7"/>
                    <path d="M19.2 12a7.2 7.2 0 0 0-.1-1.1l2-1.6-1.8-3.1-2.5 1a7.2 7.2 0 0 0-1.9-1.1l-.4-2.7H9.5l-.4 2.7a7.2 7.2 0 0 0-1.9 1.1l-2.5-1-1.8 3.1 2 1.6A7.2 7.2 0 0 0 4.8 12c0 .4 0 .7.1 1.1l-2 1.6 1.8 3.1 2.5-1a7.2 7.2 0 0 0 1.9 1.1l.4 2.7h5l.4-2.7a7.2 7.2 0 0 0 1.9-1.1l2.5 1 1.8-3.1-2-1.6c.1-.4.1-.7.1-1.1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" opacity="0.8"/>
                  </svg>
                </button>
        `.trim() : "";
        return `
            <div class="item account-item" data-account-id="${r.id}" aria-expanded="false">
              <div class="account-left">
                <div class="avatar-sm">${avatarHtml(r)}</div>
                <div class="account-text">
                  <div class="account-name-row">
                    <div class="account-name">${String(r.name || "—")}</div>
                    ${communityDisplay}
                    ${catTag}
                  </div>
                  ${sub}
                  <div class="account-meta">
                    <div class="switch-label">${r.enabled ? "啟用" : "停用"}</div>
                    <label class="switch">
                      <input type="checkbox" data-toggle-user="${r.id}" ${r.enabled ? "checked" : ""} ${r.readOnly ? "disabled" : ""} />
                      <span class="slider"></span>
                    </label>
                  </div>
                </div>
              </div>
              <div class="account-actions">
                ${settingsBtnHtml}
                <button class="icon-btn" type="button" data-edit-user="${r.id}" aria-label="編輯" title="編輯">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4 20h4l10.5-10.5a2 2 0 0 0 0-2.8l-.2-.2a2 2 0 0 0-2.8 0L5 17v3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                    <path d="M13.5 6.5 17.5 10.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
                <button class="icon-btn danger" type="button" data-delete-user="${r.id}" aria-label="刪除" title="刪除">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M9 4h6l1 2h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                    <path d="M6 6h12l-1 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 6Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                    <path d="M10 11v6M14 11v6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
              </div>
              <div class="account-detail-block" hidden>
                <div class="account-detail-row">
                  <div class="account-detail-key">電子郵件</div>
                  <div class="account-detail-val">${emailText}</div>
                </div>
                <div class="account-detail-row">
                  <div class="account-detail-key">手機號碼</div>
                  <div class="account-detail-val">${phoneText}</div>
                </div>
                <div class="account-detail-row">
                  <div class="account-detail-key">目前密碼</div>
                  <div class="account-detail-val">${passwordDisplay}<span class="account-detail-hint">${passwordHint}</span></div>
                </div>
              </div>
            </div>
          `.trim();
      }).join("") || `
            <div class="item">
              <div>
                <div style="font-weight:900;">尚無${title}帳號</div>
                <div class="meta"><span class="tag">提示</span></div>
              </div>
              <span class="tag">—</span>
            </div>
          `;

      rList.querySelectorAll(".account-detail-block").forEach((d) => {
        d.hidden = true;
      });
      if (fEl) {
        fEl.querySelectorAll("[data-cat-filter]").forEach((b) => {
          b.addEventListener("click", () => {
            const v = String(b.getAttribute("data-cat-filter") || "__all__").trim();
            state.categoryFilter = v;
            renderUserList();
          });
        });
      }
      rList.querySelectorAll("[data-toggle-user]").forEach((input) => {
        const item = input.closest(".account-item");
        if (!item) return;
        item.classList.remove("expanded");
        item.setAttribute("aria-expanded", "false");
      });

      rList.querySelectorAll("[data-toggle-user]").forEach((input) => {
        input.addEventListener("change", async () => {
          const id = input.getAttribute("data-toggle-user");
          const found = (currentUsers || []).find((x) => String(x.id || "") === String(id || ""));
          if (!id || !found || found.readOnly) return;
          const prev = Boolean(found.enabled);
          setBusy(true);
          try {
            await db.collection("users").doc(String(id)).set(
              { enabled: Boolean(input.checked), updatedAt: FieldValue.serverTimestamp() },
              { merge: true }
            );
            found.enabled = Boolean(input.checked);
            renderUserList();
          } catch {
            input.checked = prev;
          } finally {
            setBusy(false);
          }
        });
      });
    };

    const subscribeUsers = async (communityId) => {
      if (state.unsubResidents) state.unsubResidents();
      currentUsers = [];
      const rList = document.getElementById("residentList");
      if (rList) rList.innerHTML = `<div class="status">讀取中...</div>`;
      const cid = String(communityId || "");
      const view = normalizeAccountRoleView(state.accountsRoleView) || "resident";
      const base = db.collection("users");
      
      console.log("subscribeUsers called with:", { communityId, cid, view });
      
      let didLoad = false;
      const renderError = (msg) => {
        if (!rList) return;
        rList.innerHTML = `<div class="status error">${String(msg || "讀取失敗。")}</div>`;
      };
      
      const applySnap = (snap) => {
        didLoad = true;
        currentUsers = snap.docs.map((d) => {
          const v = d.data() || {};
          const role = String(v.role || "");
          if (!matchesRole(role, view)) return null;
          const cidFromDoc = String(v.community || "");
          const cidsFromDoc = Array.isArray(v.communityIds) ? v.communityIds : [];
          const communityIds = cidsFromDoc.map((x) => String(x || "").trim()).filter(Boolean);
          const codesFromDoc = Array.isArray(v.communityCodes) ? v.communityCodes : [];
          const communityCodesFromDoc = codesFromDoc.map((x) => String(x || "").trim()).filter(Boolean);
          const communityCodesFromState = (communityIds.length ? communityIds : (cidFromDoc ? [cidFromDoc] : [])).map((id) => {
            const c = (state.communities || []).find((x) => String(x && x.id ? x.id : "") === String(id || ""));
            return c ? String(c.username || "") : "";
          }).filter(Boolean);
          const communityCodes = communityCodesFromDoc.length ? communityCodesFromDoc : communityCodesFromState;
          return {
            id: d.id,
            communityId: cidFromDoc,
            communityIds: communityIds.length ? communityIds : (cidFromDoc ? [cidFromDoc] : []),
            communityCodes,
            unit: String(v.houseNo || v.unit || ""),
            name: String(v.displayName || v.name || ""),
            username: String(v.username || v.email || v.phone || ""),
            role: String(v.role || ""),
            email: String(v.email || ""),
            phone: String(v.phone || ""),
            passwordPlain: String(v.passwordPlain || ""),
            hasPasswordHash: Boolean(v.passwordHash),
            address: String(v.address || ""),
            residentRoles: Array.isArray(v.residentRoles) ? v.residentRoles : [],
            residentRoleOther: String(v.residentRoleOther || ""),
            avatarDataUrl: String(v.avatarDataUrl || ""),
            enabled: v.enabled !== false,
            category: String(v.category || v.residentCategory || ""),
            accessiblePages: Array.isArray(v.accessiblePages) ? v.accessiblePages : null,
            permissions: (v.permissions && typeof v.permissions === "object") ? JSON.parse(JSON.stringify(v.permissions)) : null,
          };
        }).filter(Boolean);
        
        if (view === "admin") {
          const me = auth && auth.currentUser ? auth.currentUser : null;
          const email = me && me.email ? String(me.email || "").trim() : "";
          if (email) {
            const exists = currentUsers.some((u) => String(u.username || "").toLowerCase() === email.toLowerCase());
            if (!exists) {
              currentUsers.unshift({
                id: "__auth_admin__",
                communityId: "",
                unit: "",
                name: email,
                username: email,
                role: "系統管理員",
                email,
                phone: "",
                address: "",
                residentRoles: [],
                residentRoleOther: "",
                avatarDataUrl: "",
                enabled: true,
                category: "",
                readOnly: true,
              });
            }
          }
        }
        renderUserList();
      };
      
      const onError = (err) => {
        const code = String(err && err.code ? err.code : "");
        const msg =
          code.includes("permission-denied") ? "讀取失敗：沒有權限（請用系統管理員帳號登入）。" :
          code.includes("unavailable") ? "讀取失敗：連線不穩定，請稍後再試。" :
          "讀取住戶資料失敗，請稍後再試。";
        if (!didLoad) renderError(msg);
        if (statusEl) {
          statusEl.textContent = msg;
          statusEl.classList.add("error");
        }
      };
      
      const t = window.setTimeout(() => {
        if (didLoad) return;
        renderError("讀取逾時，請確認網路或重新登入後再試。");
      }, 8000);
      
      try {
        if (view === "admin") {
          const q = base.where("role", "in", ["系統管理員", "系統管理者", "系統", "admin"]);
          const snap = await q.get();
          window.clearTimeout(t);
          applySnap(snap);
        } else {
          const snap = await base.get();
          window.clearTimeout(t);
          applySnap(snap);
        }
      } catch (err) {
        window.clearTimeout(t);
        onError(err);
      }
      
      state.unsubResidents = null;
    };

    communitySelect.addEventListener("change", () => {
      if (communitySelect.value) {
        setActiveCommunityId(communitySelect.value);
      }
      subscribeUsers(communitySelect.value);
    });

    const clearModalStatus = () => {
      if (!modalStatus) return;
      modalStatus.hidden = true;
      modalStatus.textContent = "";
      modalStatus.classList.remove("error");
    };

    const showModalError = (msg) => {
      if (!modalStatus) return;
      modalStatus.hidden = false;
      modalStatus.textContent = msg;
      modalStatus.classList.add("error");
    };

    const closeModal = () => {
      if (!modal) return;
      modal.hidden = true;
      detachKeydown();
      detachKeydown = () => {};
      clearModalStatus();
    };

    let pageAccessModal = null;
    let detachPageAccessKeydown = () => {};

    const closePageAccessModal = () => {
      if (!pageAccessModal) return;
      pageAccessModal.hidden = true;
      detachPageAccessKeydown();
      detachPageAccessKeydown = () => {};
    };

    const openPageAccessModal = (user) => {
      if (!user) return;
      const uid = String(user.id || "");
      if (!uid) return;
      const FieldValue = (window.firebase && window.firebase.firestore && window.firebase.firestore.FieldValue) ? window.firebase.firestore.FieldValue : null;

      if (!pageAccessModal) {
        pageAccessModal = document.createElement("div");
        pageAccessModal.className = "modal";
        pageAccessModal.id = "pageAccessModal";
        pageAccessModal.hidden = true;
        pageAccessModal.innerHTML = `
          <div class="modal-backdrop" data-modal-close="1"></div>
          <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="pageAccessModalTitle" style="width:80vw;max-width:80vw;height:auto;max-height:80vh;grid-template-rows:auto auto auto;">
            <div class="modal-hd">
              <h3 class="modal-title" id="pageAccessModalTitle">頁面切換設定</h3>
              <button class="modal-close" type="button" id="btnClosePageAccessModal" aria-label="關閉">×</button>
            </div>
            <div class="modal-body" style="grid-template-rows:auto auto auto;">
              <div style="font-size:14px;color:rgba(31,41,55,0.85);font-weight:700;line-height:1.5;">除預設登入「社區」頁面外，勾選可切換的頁面</div>
              <div class="check-grid" id="pageAccessGrid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:4px;">
                <label class="check" style="display:flex;align-items:flex-start;padding:12px;border:1px solid rgba(17,24,39,0.1);border-radius:10px;">
                  <input type="checkbox" value="resident" style="margin-top:2px;" />
                  <div style="display:grid;gap:2px;"><strong style="font-weight:900;">住戶前台</strong><small style="color:rgba(31,41,55,0.6);font-weight:600;">住戶資料頁面（首頁、管委會、客服分頁）</small></div>
                </label>
                <label class="check" style="display:flex;align-items:flex-start;padding:12px;border:1px solid rgba(17,24,39,0.1);border-radius:10px;">
                  <input type="checkbox" value="board" style="margin-top:2px;" />
                  <div style="display:grid;gap:2px;"><strong style="font-weight:900;">看板</strong><small style="color:rgba(31,41,55,0.6);font-weight:600;">電子看板頁面</small></div>
                </label>
                <label class="check" style="display:flex;align-items:flex-start;padding:12px;border:1px solid rgba(17,24,39,0.1);border-radius:10px;">
                  <input type="checkbox" value="table" style="margin-top:2px;" />
                  <div style="display:grid;gap:2px;"><strong style="font-weight:900;">桌板</strong><small style="color:rgba(31,41,55,0.6);font-weight:600;">會議桌板頁面</small></div>
                </label>
                <label class="check" style="display:flex;align-items:flex-start;padding:12px;border:1px solid rgba(17,24,39,0.1);border-radius:10px;">
                  <input type="checkbox" value="shop" style="margin-top:2px;" />
                  <div style="display:grid;gap:2px;"><strong style="font-weight:900;">商店</strong><small style="color:rgba(31,41,55,0.6);font-weight:600;">生活商店頁面</small></div>
                </label>
              </div>
              <div class="status" id="pageAccessStatus" hidden></div>
            </div>
            <div class="modal-ft">
              <button class="btn" type="button" id="btnCancelPageAccessModal">關閉</button>
              <button class="btn btn-primary" type="button" id="btnSavePageAccessModal">儲存</button>
            </div>
          </div>
        `;
        if (document.body) document.body.appendChild(pageAccessModal);
      }

      const titleEl = pageAccessModal.querySelector("#pageAccessModalTitle");
      const grid = pageAccessModal.querySelector("#pageAccessGrid");
      const statusEl = pageAccessModal.querySelector("#pageAccessStatus");
      const closeBtn = pageAccessModal.querySelector("#btnClosePageAccessModal");
      const cancelBtn = pageAccessModal.querySelector("#btnCancelPageAccessModal");
      const saveBtn = pageAccessModal.querySelector("#btnSavePageAccessModal");
      const backdrop = pageAccessModal.querySelector("[data-modal-close]");

      const displayName = String(user.name || user.username || user.email || uid);
      if (titleEl) titleEl.textContent = `頁面切換設定｜${displayName}`;

      const currentPages = Array.isArray(user.accessiblePages) ? user.accessiblePages.slice() : [];
      const checkboxes = grid ? grid.querySelectorAll("input[type=\"checkbox\"]") : [];
      checkboxes.forEach((cb) => {
        const v = String(cb.value || "");
        cb.checked = currentPages.indexOf(v) !== -1;
      });

      if (statusEl) {
        statusEl.hidden = true;
        statusEl.textContent = "";
        statusEl.classList.remove("error");
      }
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "儲存";
      }

      const onKey = (e) => { if (e.key === "Escape") closePageAccessModal(); };
      document.addEventListener("keydown", onKey);
      detachPageAccessKeydown = () => document.removeEventListener("keydown", onKey);

      if (closeBtn && !closeBtn._paBound) {
        closeBtn.addEventListener("click", closePageAccessModal);
        closeBtn._paBound = true;
      }
      if (cancelBtn && !cancelBtn._paBound) {
        cancelBtn.addEventListener("click", closePageAccessModal);
        cancelBtn._paBound = true;
      }
      if (backdrop && !backdrop._paBound) {
        backdrop.addEventListener("click", closePageAccessModal);
        backdrop._paBound = true;
      }
      if (saveBtn && !saveBtn._paBound) {
        saveBtn.addEventListener("click", async () => {
          if (saveBtn.disabled) return;
          const selected = [];
          grid.querySelectorAll("input[type=\"checkbox\"]").forEach((cb) => {
            if (cb.checked) selected.push(String(cb.value || ""));
          });
          saveBtn.disabled = true;
          saveBtn.textContent = "儲存中…";
          try {
            const payload = { accessiblePages: selected };
            if (FieldValue && FieldValue.serverTimestamp) payload.updatedAt = FieldValue.serverTimestamp();
            await db.collection("users").doc(uid).set(payload, { merge: true });
            const found = (currentUsers || []).find((x) => String(x.id || "") === uid);
            if (found) found.accessiblePages = selected.slice();
            if (statusEl) {
              statusEl.hidden = false;
              statusEl.classList.remove("error");
              statusEl.textContent = "已儲存設定";
            }
            window.setTimeout(() => {
              closePageAccessModal();
            }, 500);
          } catch (err) {
            saveBtn.disabled = false;
            saveBtn.textContent = "儲存";
            if (statusEl) {
              statusEl.hidden = false;
              statusEl.classList.add("error");
              statusEl.textContent = "儲存失敗，請稍後再試。";
            }
          }
        });
        saveBtn._paBound = true;
      }

      pageAccessModal.hidden = false;
    };

    const bindCommunityPermissionEvents = () => {
      if (!communityPermissionsGridEl) return;
      communityPermissionsGridEl.querySelectorAll("button[data-perm-action]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const act = String(btn.getAttribute("data-perm-action") || "").trim();
          const cat = (inputCategory && inputCategory.value) ? String(inputCategory.value) : "管理員";
          const enabledSet = _communityEnabledSet;
          let base = cloneCommunityPermissions(_communityPermissionsState || defaultCommunityPermissionsFor(cat, enabledSet), enabledSet);
          if (act === "view-all") {
            Object.keys(base.pages).forEach((pid) => {
              if (enabledSet && !enabledSet.has(pid)) return;
              const p = base.pages[pid];
              p.view = true;
              Object.keys(p.tabs || {}).forEach((tid) => {
                p.tabs[tid] = p.tabs[tid] || {};
                p.tabs[tid].view = true;
              });
            });
          } else if (act === "edit-all") {
            Object.keys(base.pages).forEach((pid) => {
              if (enabledSet && !enabledSet.has(pid)) return;
              const p = base.pages[pid];
              p.view = true;
              p.edit = true;
              Object.keys(p.tabs || {}).forEach((tid) => {
                p.tabs[tid] = { view: true, edit: true };
              });
            });
          } else if (act === "reset") {
            base = defaultCommunityPermissionsFor(cat, enabledSet);
          } else {
            return;
          }
          _communityPermissionsState = base;
          const suffix = editUserId ? String(editUserId).slice(0, 8) : "newPerms";
          communityPermissionsGridEl.innerHTML = buildCommunityPermissionGridHtml(_communityPermissionsState, "perm_" + suffix, "社區後台分頁 / 子分頁權限", enabledSet);
          bindCommunityPermissionEvents();
        });
      });
      communityPermissionsGridEl.querySelectorAll("input[type=\"checkbox\"][data-perm-page]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const pid = String(cb.getAttribute("data-perm-page") || "").trim();
          const tid = String(cb.getAttribute("data-perm-tab") || "").trim();
          const kind = String(cb.getAttribute("data-perm-kind") || "").trim();
          const checked = !!cb.checked;
          if (!pid || !_communityPermissionsState || !_communityPermissionsState.pages || !_communityPermissionsState.pages[pid]) return;
          if (_communityEnabledSet && !_communityEnabledSet.has(pid)) {
            cb.checked = false;
            return;
          }
          const page = _communityPermissionsState.pages[pid];
          const syncViewMaster = (val) => {
            communityPermissionsGridEl.querySelectorAll(`input[type=\"checkbox\"][data-perm-page=\"${pid}\"][data-perm-kind=\"view_master\"],input[type=\"checkbox\"][data-perm-page=\"${pid}\"][data-perm-kind=\"view\"]:not([data-perm-tab])`).forEach((el) => {
              if (el !== cb) el.checked = !!val;
            });
          };
          if (!tid) {
            if (kind === "view" || kind === "view_master") {
              page.view = checked;
              syncViewMaster(checked);
              if (!checked) {
                page.edit = false;
                Object.keys(page.tabs || {}).forEach((id) => {
                  page.tabs[id] = page.tabs[id] || {};
                  page.tabs[id].view = false;
                  page.tabs[id].edit = false;
                });
                communityPermissionsGridEl.querySelectorAll(`input[type=\"checkbox\"][data-perm-page=\"${pid}\"][data-perm-kind=\"edit\"]:not([data-perm-tab])`).forEach((el) => (el.checked = false));
                communityPermissionsGridEl.querySelectorAll(`input[type=\"checkbox\"][data-perm-page=\"${pid}\"][data-perm-tab]`).forEach((el) => (el.checked = false));
              }
            } else if (kind === "edit") {
              page.edit = checked;
              if (checked) {
                page.view = true;
                syncViewMaster(true);
                Object.keys(page.tabs || {}).forEach((id) => {
                  page.tabs[id] = { view: true, edit: true };
                });
                communityPermissionsGridEl.querySelectorAll(`input[type=\"checkbox\"][data-perm-page=\"${pid}\"][data-perm-tab]`).forEach((el) => (el.checked = true));
              }
            }
          } else {
            if (!page.tabs) page.tabs = {};
            if (!page.tabs[tid]) page.tabs[tid] = { view: false, edit: false };
            const tab = page.tabs[tid];
            if (kind === "view") {
              tab.view = checked;
              if (!checked) {
                tab.edit = false;
                communityPermissionsGridEl.querySelectorAll(`input[type=\"checkbox\"][data-perm-page=\"${pid}\"][data-perm-tab=\"${tid}\"][data-perm-kind=\"edit\"]`).forEach((el) => (el.checked = false));
              }
            } else if (kind === "edit") {
              tab.edit = checked;
              if (checked) {
                tab.view = true;
                communityPermissionsGridEl.querySelectorAll(`input[type=\"checkbox\"][data-perm-page=\"${pid}\"][data-perm-tab=\"${tid}\"][data-perm-kind=\"view\"]`).forEach((el) => (el.checked = true));
              }
            }
          }
        });
      });
      if (inputCategory && !inputCategory._permBound) {
        inputCategory._permBound = true;
        inputCategory.addEventListener("change", () => {
          if (!fieldCommunityPermissions || fieldCommunityPermissions.hidden || fieldCommunityPermissions.style.display === "none") return;
          const cat = String(inputCategory.value || "管理員").trim() || "管理員";
          const enabledSet = _communityEnabledSet;
          _communityPermissionsState = defaultCommunityPermissionsFor(cat, enabledSet);
          const suffix = editUserId ? String(editUserId).slice(0, 8) : "newPerms";
          communityPermissionsGridEl.innerHTML = buildCommunityPermissionGridHtml(_communityPermissionsState, "permCat_" + suffix, "社區後台分頁 / 子分頁權限", enabledSet);
          bindCommunityPermissionEvents();
        });
      }
    };

    const openModal = () => {
      if (!modal) return;
      setOptions();
      const cid = String(communitySelect.value || "");
      if (inputCommunity && cid) inputCommunity.value = cid;
      editUserId = "";
      forceCreateUser = false;
      applyModalMode(normalizeAccountRoleView(state.accountsRoleView) || "resident");
      if (COMMUNITY_LIKE_ROLE_VIEWS.has(modalRoleView)) {
        setSelectedCommunityIds(cid ? [cid] : []);
      } else {
        setSelectedCommunityIds([]);
      }
      if (modalTitleEl) modalTitleEl.setAttribute("data-mode", "create");
      if (submitBtn) submitBtn.textContent = "建立";
      if (inputCategory) {
        if (modalRoleView === "worker") inputCategory.value = "清潔";
        else if (modalRoleView === "company") inputCategory.value = "";
        else if (COMMUNITY_LIKE_ROLE_VIEWS.has(modalRoleView)) inputCategory.value = "管理員";
        else if (modalRoleView === "admin") inputCategory.value = "";
        else inputCategory.value = "住戶";
      }
      avatarFile = null;
      setAvatarPreview("");
      if (inputUnit) inputUnit.value = "";
      if (inputName) inputName.value = "";
      if (inputEmail) inputEmail.value = "";
      if (inputPhone) inputPhone.value = "";
      if (inputPassword) inputPassword.value = "";
      if (inputAddress) inputAddress.value = "";
      if (rolesWrap) rolesWrap.querySelectorAll("input[type=\"checkbox\"]").forEach((el) => (el.checked = false));
      if (roleOtherText) roleOtherText.value = "";
      syncOtherRoleInput();
      if (modalRoleView === "community" && communityPermissionsGridEl) {
        const primaryCid = (() => {
          const sel = getSelectedCommunityIds();
          if (Array.isArray(sel) && sel.length) return String(sel[0] || "");
          if (inputCommunity && inputCommunity.value) return String(inputCommunity.value || "");
          return String(communitySelect.value || "");
        })();
        const enabledSet = getCommunityEnabledModules(primaryCid);
        _communityEnabledSet = enabledSet;
        const cat = (inputCategory && inputCategory.value) ? String(inputCategory.value) : "管理員";
        _communityPermissionsState = defaultCommunityPermissionsFor(cat, enabledSet);
        communityPermissionsGridEl.innerHTML = buildCommunityPermissionGridHtml(_communityPermissionsState, "newPerms", "社區後台分頁 / 子分頁權限", enabledSet);
        bindCommunityPermissionEvents();
      } else if (communityPermissionsGridEl) {
        _communityEnabledSet = null;
        communityPermissionsGridEl.innerHTML = "";
      }
      if (inputEnabled) inputEnabled.value = "true";
      clearModalStatus();
      modal.hidden = false;
      if (modalRoleView === "resident") {
        if (inputUnit) inputUnit.focus();
      } else {
        if (inputName) inputName.focus();
      }
      unitTouched = false;
      if (unitMatchBadge) {
        unitMatchBadge.hidden = true;
        unitMatchBadge.classList.remove("show");
        unitMatchBadge.style.display = "none";
      }
      const onKeydown = (e) => {
        if (e.key === "Escape") closeModal();
      };
      document.addEventListener("keydown", onKeydown);
      detachKeydown = () => document.removeEventListener("keydown", onKeydown);
    };

    const openEditModal = (user) => {
      if (!modal || !user) return;
      forceCreateUser = Boolean(user.readOnly);
      editUserId = forceCreateUser ? "" : String(user.id || "");
      const view = storedRoleValueToView(user.role);
      applyModalMode(view);
      if (modalTitleEl) modalTitleEl.setAttribute("data-mode", "edit");
      if (submitBtn) submitBtn.textContent = "儲存";
      setOptions();

      if (inputCategory) {
        if (modalRoleView === "company") inputCategory.value = normalizeText(user.category || "");
        else inputCategory.value = normalizeText(user.category || "住戶") || "住戶";
      }
      if (inputCommunity && user.communityId) inputCommunity.value = String(user.communityId || "");
      if (COMMUNITY_LIKE_ROLE_VIEWS.has(modalRoleView)) {
        const ids = Array.isArray(user.communityIds) && user.communityIds.length ? user.communityIds : (user.communityId ? [user.communityId] : []);
        setSelectedCommunityIds(ids);
      } else {
        setSelectedCommunityIds([]);
      }
      if (inputUnit) inputUnit.value = normalizeText(user.unit || "");
      if (inputName) inputName.value = normalizeText(user.name || "");
      if (inputEmail) inputEmail.value = normalizeText(user.email || "");
      if (inputPhone) inputPhone.value = normalizeText(user.phone || "");
      if (inputPassword) inputPassword.value = "";
      if (inputAddress) inputAddress.value = normalizeText(user.address || "");
      if (inputEnabled) inputEnabled.value = user.enabled ? "true" : "false";
      if (rolesWrap) rolesWrap.querySelectorAll("input[type=\"checkbox\"]").forEach((el) => (el.checked = false));
      if (Array.isArray(user.residentRoles) && rolesWrap) {
        const set = new Set(user.residentRoles.map((x) => String(x || "")));
        rolesWrap.querySelectorAll("input[type=\"checkbox\"]").forEach((el) => {
          const v = String(el.value || "");
          if (set.has(v)) el.checked = true;
        });
      }
      if (roleOtherText) roleOtherText.value = normalizeText(user.residentRoleOther || "");
      if (roleOtherChk) roleOtherChk.checked = Boolean(roleOtherText && roleOtherText.value);
      syncOtherRoleInput();
      if (modalRoleView === "community" && communityPermissionsGridEl) {
        const primaryCid = (() => {
          if (user && Array.isArray(user.communityIds) && user.communityIds.length) return String(user.communityIds[0] || "");
          if (user && user.communityId) return String(user.communityId || "");
          const sel = getSelectedCommunityIds();
          if (Array.isArray(sel) && sel.length) return String(sel[0] || "");
          if (inputCommunity && inputCommunity.value) return String(inputCommunity.value || "");
          return String(communitySelect.value || "");
        })();
        const enabledSet = getCommunityEnabledModules(primaryCid);
        _communityEnabledSet = enabledSet;
        const cat = (inputCategory && inputCategory.value) ? String(inputCategory.value) : "管理員";
        _communityPermissionsState = normalizeCommunityPermissions(user && user.permissions ? user.permissions : null, cat, enabledSet);
        communityPermissionsGridEl.innerHTML = buildCommunityPermissionGridHtml(_communityPermissionsState, "editPerms_" + String(editUserId || "").slice(0, 8), "社區後台分頁 / 子分頁權限", enabledSet);
        bindCommunityPermissionEvents();
      } else if (communityPermissionsGridEl) {
        _communityEnabledSet = null;
        communityPermissionsGridEl.innerHTML = "";
      }

      avatarFile = null;
      setAvatarPreview(String(user.avatarDataUrl || ""));

      clearModalStatus();
      modal.hidden = false;
      if (inputName) inputName.focus();
      unitTouched = false;
      if (unitMatchBadge) {
        unitMatchBadge.hidden = true;
        unitMatchBadge.classList.remove("show");
        unitMatchBadge.style.display = "none";
      }
      const onKeydown = (e) => {
        if (e.key === "Escape") closeModal();
      };
      document.addEventListener("keydown", onKeydown);
      detachKeydown = () => document.removeEventListener("keydown", onKeydown);
    };

    if (addBtn) addBtn.addEventListener("click", openModal);
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (backdrop) backdrop.addEventListener("click", closeModal);

    /* 「工作／幹部」子分頁：分頁顯示與權限設定（全域共用，供工作人員頁隱藏未勾選的分頁） */
    const openWorkerTabPermModal = async (scope) => {
      const tabsMod = window.NwWorkerTabs;
      const meta = tabsMod && tabsMod.SCOPES ? tabsMod.SCOPES[scope] : null;
      if (!tabsMod || !meta) return;

      let modalEl = document.getElementById("workerTabPermModal");
      if (!modalEl) {
        modalEl = document.createElement("div");
        modalEl.className = "modal";
        modalEl.id = "workerTabPermModal";
        modalEl.hidden = true;
        modalEl.innerHTML = `
          <div class="modal-backdrop" data-wt-close="1"></div>
          <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="workerTabPermTitle" style="width:min(820px,94vw);max-width:94vw;height:auto;max-height:86vh;grid-template-rows:auto auto auto;">
            <div class="modal-hd">
              <h3 class="modal-title" id="workerTabPermTitle">分頁顯示與權限設定</h3>
              <button class="modal-close" type="button" data-wt-close="1" aria-label="關閉">×</button>
            </div>
            <div class="modal-body" style="align-content:start;gap:12px;">
              <div style="font-size:13px;color:rgba(31,41,55,.72);font-weight:700;line-height:1.55;">勾選各類別可觀看的分頁與子分頁；未勾選者，該類別登入工作人員頁時將被隱藏。</div>
              <div class="worker-tab-perm-body" style="max-height:52vh;">
                <div class="worker-tab-perm-cats" id="workerTabPermCats"></div>
                <div class="worker-tab-perm-tree" id="workerTabPermTree"></div>
              </div>
              <div class="status" id="workerTabPermStatus" hidden></div>
            </div>
            <div class="modal-ft">
              <button class="btn" type="button" data-wt-close="1">關閉</button>
              <button class="btn btn-primary" type="button" id="workerTabPermSave">儲存</button>
            </div>
          </div>`;
        document.body.appendChild(modalEl);
        modalEl.querySelectorAll("[data-wt-close]").forEach((b) => {
          b.addEventListener("click", () => { modalEl.hidden = true; });
        });
      }

      const catsEl = modalEl.querySelector("#workerTabPermCats");
      const treeEl = modalEl.querySelector("#workerTabPermTree");
      const statusEl = modalEl.querySelector("#workerTabPermStatus");
      const saveEl = modalEl.querySelector("#workerTabPermSave");
      const titleEl = modalEl.querySelector("#workerTabPermTitle");
      if (titleEl) titleEl.textContent = `分頁顯示與權限設定｜${meta.label}`;
      if (statusEl) { statusEl.hidden = true; statusEl.textContent = ""; statusEl.classList.remove("error"); }

      let permData = null;
      let activeCat = meta.categories[0] || "";
      modalEl.hidden = false;
      if (catsEl) catsEl.innerHTML = "";
      if (treeEl) treeEl.innerHTML = `<div class="muted" style="padding:16px;text-align:center;">載入中…</div>`;
      if (saveEl) { saveEl.disabled = true; saveEl.textContent = "儲存"; }

      const collectDesc = (node, out) => {
        (node.children || []).forEach((k) => { out.push(String(k.key)); collectDesc(k, out); });
        return out;
      };

      const nodeHtml = (node, set, level, parentEnabled) => {
        const key = String(node.key);
        const kids = node.children || [];
        const desc = collectDesc(node, []);
        const enabled = parentEnabled !== false;
        const checked = enabled && set.has(key);
        const attrs = `data-wt-key="${escapeHtml(key)}"${desc.length ? ` data-wt-desc="${desc.map(escapeHtml).join(" ")}"` : ""}${checked ? " checked" : ""}${enabled ? "" : " disabled"}`;
        const label = `<label${enabled ? "" : ' class="disabled"'}><input type="checkbox" ${attrs}> <span>${escapeHtml(node.label)}</span></label>`;
        if (!kids.length) return label;
        if (level === 0) {
          const inner = kids.map((k) => nodeHtml(k, set, 1, checked)).join("");
          return `<div class="worker-tab-perm-group"><div class="ln1">${label}</div><div class="worker-tab-perm-children">${inner}</div></div>`;
        }
        if (level === 1) {
          const grand = kids.map((k) => nodeHtml(k, set, 2, checked)).join("");
          return `<div class="worker-tab-perm-sub"><div class="ln2">${label}</div><div class="third">${grand}</div></div>`;
        }
        return label;
      };

      const renderTree = () => {
        if (!treeEl) return;
        const set = new Set(permData[scope][activeCat] || tabsMod.defaultKeys());
        treeEl.innerHTML = tabsMod.CATALOG.map((node) => nodeHtml(node, set, 0, true)).join("");
        treeEl.querySelectorAll("input[data-wt-key]").forEach((cb) => {
          cb.onchange = () => {
            const key = String(cb.getAttribute("data-wt-key") || "");
            const desc = String(cb.getAttribute("data-wt-desc") || "").split(" ").filter(Boolean);
            const cur = new Set(permData[scope][activeCat] || []);
            if (cb.checked) { cur.add(key); desc.forEach((d) => cur.add(d)); }
            else { cur.delete(key); desc.forEach((d) => cur.delete(d)); }
            permData[scope][activeCat] = Array.from(cur);
            renderTree();
          };
        });
      };

      const renderCats = () => {
        if (!catsEl) return;
        catsEl.innerHTML = meta.categories.map((c) => {
          const on = c === activeCat;
          return `<button type="button" class="worker-tab-perm-cat${on ? " active" : ""}" data-wt-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`;
        }).join("");
        catsEl.querySelectorAll("[data-wt-cat]").forEach((b) => {
          b.onclick = () => {
            activeCat = String(b.getAttribute("data-wt-cat") || "");
            if (statusEl) statusEl.hidden = true;
            renderCats();
            renderTree();
          };
        });
      };

      try {
        const loaded = tabsMod.normalizeData(await tabsMod.load(db));
        meta.categories.forEach((cat) => {
          if (!Array.isArray(loaded[scope][cat])) loaded[scope][cat] = tabsMod.defaultKeys();
        });
        permData = loaded;
        renderCats();
        renderTree();
        if (saveEl) saveEl.disabled = false;
      } catch (e) {
        if (treeEl) treeEl.innerHTML = `<div class="muted" style="padding:16px;text-align:center;">讀取失敗，請稍後再試。</div>`;
      }

      if (saveEl) {
        saveEl.onclick = async () => {
          if (!permData || saveEl.disabled) return;
          saveEl.disabled = true;
          saveEl.textContent = "儲存中…";
          try {
            await tabsMod.save(db, permData);
            if (statusEl) { statusEl.hidden = false; statusEl.classList.remove("error"); statusEl.textContent = "已儲存設定"; }
          } catch (e) {
            if (statusEl) { statusEl.hidden = false; statusEl.classList.add("error"); statusEl.textContent = `儲存失敗：${e && e.message ? e.message : "請稍後再試"}`; }
          } finally {
            saveEl.disabled = false;
            saveEl.textContent = "儲存";
          }
        };
      }
    };

    const workerTabPermBtn = document.getElementById("btnWorkerTabPerm");
    if (workerTabPermBtn) {
      workerTabPermBtn.addEventListener("click", () => {
        const v = normalizeAccountRoleView(state.accountsRoleView) || "resident";
        if (v === "worker") openWorkerTabPermModal("worker");
        else if (v === "company") openWorkerTabPermModal("company");
      });
    }
    if (inputUnit) inputUnit.addEventListener("input", () => {
      unitTouched = true;
      updateUnitMatch();
    });
    if (inputCommunity) inputCommunity.addEventListener("change", () => {
      if (!unitTouched && unitMatchBadge) {
        unitMatchBadge.hidden = true;
        unitMatchBadge.classList.remove("show");
        unitMatchBadge.style.display = "none";
      }
      updateUnitMatch();
    });
    if (roleOtherChk) roleOtherChk.addEventListener("change", syncOtherRoleInput);
    if (avatarUploader && avatarInput) {
      const openPicker = () => avatarInput.click();
      avatarUploader.addEventListener("click", openPicker);
      avatarUploader.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPicker();
        }
      });
      avatarInput.addEventListener("change", () => {
        const file = avatarInput.files && avatarInput.files[0];
        if (!file) return;
        avatarFile = file;
        const reader = new FileReader();
        reader.onload = () => setAvatarPreview(String(reader.result || ""));
        reader.readAsDataURL(file);
      });
    }

    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const categoryRaw = normalizeText(inputCategory ? inputCategory.value : "");
        const category = categoryRaw || "住戶";
        const communityId = normalizeText(inputCommunity ? inputCommunity.value : "") || normalizeText(communitySelect.value || "");
        const unit = normalizeText(inputUnit ? inputUnit.value : "");
        const name = normalizeText(inputName ? inputName.value : "");
        const email = normalizeText(inputEmail ? inputEmail.value : "");
        const phone = normalizeText(inputPhone ? inputPhone.value : "");
        const passwordRaw = normalizeText(inputPassword ? inputPassword.value : "");
        const address = normalizeText(inputAddress ? inputAddress.value : "");
        const enabled = String(inputEnabled ? inputEnabled.value : "true") === "true";
        const isResident = modalRoleView === "resident";
        const isCommunityLike = COMMUNITY_LIKE_ROLE_VIEWS.has(modalRoleView);
        const requiredCommunity = isResident || isCommunityLike;
        const selectedCommunityIds = isCommunityLike ? getSelectedCommunityIds() : (communityId ? [communityId] : []);
        const primaryCommunityId = selectedCommunityIds.length ? String(selectedCommunityIds[0] || "").trim() : "";
        const primaryCommunityCode = (() => {
          if (!primaryCommunityId) return "";
          const c = (state.communities || []).find((x) => String(x && x.id ? x.id : "") === String(primaryCommunityId));
          return c ? String(c.username || "") : "";
        })();
        if (!name) {
          showModalError("請填寫姓名。");
          return;
        }
        if (modalRoleView === "company" && !categoryRaw) {
          showModalError("請選擇幹部類別。");
          return;
        }
        if (requiredCommunity && !primaryCommunityId) {
          showModalError("請選擇服務社區。");
          return;
        }
        if (isResident && !unit) {
          showModalError("請填寫戶號。");
          return;
        }
        if (!email || !phone) {
          showModalError("電子郵件與手機號碼皆為必填。");
          return;
        }
        const phoneNormalized = normalizePhoneDigits(phone);
        if (!phoneNormalized) {
          showModalError("手機號碼格式不正確。");
          return;
        }
        const loginAccount = email;
        const password = editUserId ? passwordRaw : (passwordRaw || (isCommunityLike ? primaryCommunityCode : phone));
        if (!password && !editUserId) {
          showModalError(isCommunityLike ? "未設定預設密碼時，預設會使用社區代號；請填寫預設密碼或確認社區代號已設定。" : "未設定預設密碼時，預設會使用手機號碼；請填寫手機號碼或預設密碼。");
          return;
        }
        if (!editUserId && String(password || "").length < 6) {
          showModalError("預設密碼至少需 6 個字元；未填寫時系統會改用社區代號或手機號碼作為預設密碼。");
          return;
        }
        const { roles, extra } = readResidentRoles();
        if (isResident) {
          if (roles.includes("其他") && !extra) {
            showModalError("已選擇「其他」，請輸入自定義角色。");
            return;
          }
        }

        setBusy(true);
        let createdAuth = null;
        try {
          const isEdit = Boolean(editUserId) && !forceCreateUser;
          let id = isEdit ? String(editUserId) : "";
          if (!isEdit) {
            const isCurrentAdmin = Boolean(forceCreateUser) && modalRoleView === "admin" && auth.currentUser && auth.currentUser.uid;
            if (isCurrentAdmin) {
              id = String(auth.currentUser.uid);
            } else {
              createdAuth = await createAuthUser(email, password);
              id = String(createdAuth.uid);
            }
          }
          if (!id) {
            showModalError("建立失敗，請稍後再試。");
            return;
          }
          const roleValue = viewToStoredRoleValue(modalRoleView);
          const passwordHash = password ? await sha256Hex(password) : "";
          const avatarDataUrl = avatarFile ? await fileToAvatarDataUrl(avatarFile) : "";
          const selectedCodes = selectedCommunityIds.map((id) => {
            const c = (state.communities || []).find((x) => String(x && x.id ? x.id : "") === String(id || ""));
            return c ? String(c.username || "") : "";
          }).filter(Boolean);
          const selectedNames = selectedCommunityIds.map((id) => {
            const c = (state.communities || []).find((x) => String(x && x.id ? x.id : "") === String(id || ""));
            return c ? String(c.name || "") : "";
          }).filter(Boolean);
          const payload = {
            role: roleValue,
            category,
            community: String((requiredCommunity ? primaryCommunityId : "default") || "default"),
            communityIds: requiredCommunity ? selectedCommunityIds : [],
            communityCodes: requiredCommunity ? selectedCodes : [],
            communityNames: requiredCommunity ? selectedNames : [],
            houseNo: isResident ? unit : "",
            displayName: name,
            username: loginAccount,
            email,
            phone,
            phoneNormalized,
            address,
            enabled: Boolean(enabled),
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (isResident) {
            payload.residentRoles = roles;
            payload.residentRoleOther = extra;
          }
          if (avatarDataUrl) payload.avatarDataUrl = avatarDataUrl;
          if (passwordHash) {
            payload.passwordHash = passwordHash;
            payload.passwordHashAlg = "SHA-256";
            payload.passwordUpdatedAt = FieldValue.serverTimestamp();
          }
          if (!isEdit || passwordRaw) {
            payload.passwordPlain = String(password || "");
            payload.passwordPlainUpdatedAt = FieldValue.serverTimestamp();
          }
          if (!isEdit) payload.createdAt = FieldValue.serverTimestamp();
          let resolvedPermissions = null;
          if (modalRoleView === "community") {
            const permCat = normalizeText(inputCategory ? inputCategory.value : category) || category || "管理員";
            const enabledSet = getCommunityEnabledModules(primaryCommunityId);
            resolvedPermissions = readCommunityPermissionsFromDom(communityPermissionsGridEl, permCat, enabledSet);
            payload.permissions = resolvedPermissions;
          }
          await db.collection("users").doc(id).set(payload, { merge: true });
          const c = (state.communities || []).find((x) => String(x && x.id ? x.id : "") === String(payload.community || ""));
          const communityCode = c ? String(c.username || "") : "";
          await upsertUserLookup({ phoneNormalized, email, phone, uid: id, community: payload.community, communityCode, role: payload.role });

          const existingIdx = (currentUsers || []).findIndex((x) => String(x && x.id ? x.id : "") === String(id));
          const existing = existingIdx >= 0 ? (currentUsers[existingIdx] || null) : null;
          const resolvedAvatarDataUrl = avatarDataUrl ? avatarDataUrl : String(existing && existing.avatarDataUrl ? existing.avatarDataUrl : "");
          const hasPasswordHashNext = Boolean(passwordHash) || Boolean(existing && existing.hasPasswordHash);
          const passwordPlainNext = isEdit ? (passwordRaw ? String(passwordRaw || "") : String(existing && existing.passwordPlain ? existing.passwordPlain : "")) : String(password || "");
          const permissionsNext = resolvedPermissions
            ? JSON.parse(JSON.stringify(resolvedPermissions))
            : (existing && existing.permissions && typeof existing.permissions === "object"
              ? JSON.parse(JSON.stringify(existing.permissions))
              : null);
          const nextItem = {
            id: String(id),
            communityId: String(payload.community || "default"),
            communityIds: Array.isArray(payload.communityIds) ? payload.communityIds : [],
            communityCodes: Array.isArray(payload.communityCodes) ? payload.communityCodes : [],
            unit: String(payload.houseNo || ""),
            name: String(payload.displayName || ""),
            username: String(payload.username || payload.email || payload.phone || ""),
            role: String(payload.role || ""),
            email: String(payload.email || ""),
            phone: String(payload.phone || ""),
            passwordPlain: passwordPlainNext,
            hasPasswordHash: hasPasswordHashNext,
            address: String(payload.address || ""),
            residentRoles: Array.isArray(payload.residentRoles) ? payload.residentRoles : [],
            residentRoleOther: String(payload.residentRoleOther || ""),
            avatarDataUrl: resolvedAvatarDataUrl,
            enabled: payload.enabled !== false,
            category: String(payload.category || ""),
            accessiblePages: Array.isArray(existing && existing.accessiblePages) ? existing.accessiblePages.slice() : null,
            permissions: permissionsNext,
          };
          if (existingIdx >= 0) {
            currentUsers[existingIdx] = { ...(currentUsers[existingIdx] || {}), ...nextItem };
          } else {
            currentUsers.unshift(nextItem);
          }
          if (String(state.accountsRoleView || "resident") === "admin") {
            const me = auth && auth.currentUser ? auth.currentUser : null;
            const myEmail = me && me.email ? String(me.email || "").trim().toLowerCase() : "";
            if (myEmail) {
              const hasReal = currentUsers.some((u) => String(u && (u.username || u.email) ? (u.username || u.email) : "").trim().toLowerCase() === myEmail && String(u.id || "") !== "__auth_admin__");
              if (hasReal) currentUsers = currentUsers.filter((u) => String(u && u.id ? u.id : "") !== "__auth_admin__");
            }
          }
          // 若角色被變更為其他分頁的角色，從目前分頁清單移除（該帳號已改列於其他角色分頁）
          const nextRoleView = normalizeAccountRoleView(modalRoleView) || "resident";
          const currentTabView = normalizeAccountRoleView(state.accountsRoleView) || "resident";
          if (nextRoleView !== currentTabView) {
            currentUsers = currentUsers.filter((u) => String(u && u.id ? u.id : "") !== String(id));
          }
          renderUserList();

          if (communitySelect.value !== String(primaryCommunityId || "")) {
            communitySelect.value = String(primaryCommunityId || "");
            setActiveCommunityId(communitySelect.value);
            subscribeUsers(communitySelect.value);
          }
          if (statusEl) {
            statusEl.textContent = isEdit ? "已更新帳號。" : "已建立帳號。";
            statusEl.classList.remove("error");
          }
          closeModal();
        } catch (err) {
          if (createdAuth && createdAuth.user && typeof createdAuth.user.delete === "function") {
            try {
              await createdAuth.user.delete();
            } catch {}
          }
          try { console.error("[系統後台] 帳號儲存失敗：", err); } catch {}
          const isEditMode = Boolean(editUserId) && !forceCreateUser;
          const code = String(err && err.code ? err.code : "");
          const rawMsg = String(err && err.message ? err.message : "");
          const action = isEditMode ? "更新" : "建立";
          let message = `${action}失敗，請稍後再試。`;
          if (code.includes("permission-denied")) {
            message = `${action}失敗：目前登入的帳號沒有寫入權限，請改用系統管理員帳號操作。`;
          } else if (code.includes("email-already-in-use")) {
            message = "此電子郵件已被註冊過，請改用其他電子郵件。";
          } else if (code.includes("invalid-email")) {
            message = "電子郵件格式不正確，請重新確認。";
          } else if (code.includes("weak-password")) {
            message = "密碼強度不足（至少 6 個字元），請填寫較長的預設密碼。";
          } else if (code.includes("operation-not-allowed")) {
            message = "此專案尚未啟用「電子郵件／密碼」登入方式，請先在 Firebase 主控台開啟。";
          } else if (code.includes("too-many-requests")) {
            message = "嘗試次數過多，請稍後再試。";
          } else if (code.includes("network-request-failed") || code.includes("unavailable")) {
            message = "網路連線不穩定，請稍後再試。";
          } else if (code) {
            message = `${action}失敗：${code}`;
          } else if (rawMsg) {
            message = `${action}失敗：${rawMsg}`;
          }
          showModalError(message);
        } finally {
          if (createdAuth && createdAuth.auth) {
            try {
              await createdAuth.auth.signOut();
            } catch {}
          }
          setBusy(false);
        }
      });
    }

    const isAdminView = state.accountsRoleView === "admin";
    if (accountsCommunityField) {
      if (isAdminView) accountsCommunityField.remove();
      else accountsCommunityField.hidden = false;
    }
    communitySelect.disabled = Boolean(isAdminView);
    if (inputCommunity) inputCommunity.disabled = Boolean(isAdminView);
    
    // Initial data load for accounts
    subscribeUsers(communitySelect.value || "");

    const rList = document.getElementById("residentList");
    if (rList) {
      rList.addEventListener("click", async (e) => {
        const editBtn = e.target && e.target.closest ? e.target.closest("[data-edit-user]") : null;
        if (editBtn) {
          const id = editBtn.getAttribute("data-edit-user");
          const found = (currentUsers || []).find((x) => String(x.id || "") === String(id || ""));
          if (!found) return;
          openEditModal(found);
          return;
        }
        const delBtn = e.target && e.target.closest ? e.target.closest("[data-delete-user]") : null;
        if (delBtn) {
          const id = delBtn.getAttribute("data-delete-user");
          const found = (currentUsers || []).find((x) => String(x.id || "") === String(id || ""));
          if (!id || !found) return;
          const ok = await (window.nwConfirm ? window.nwConfirm({
            title: "確認刪除",
            message: `確定要刪除此帳號「${String(found.username || found.name || id)}」？此操作無法復原。`,
            okText: "刪除",
            cancelText: "取消",
            danger: true,
          }) : Promise.resolve(window.confirm("確定要刪除？此操作無法復原。")));
          if (!ok) return;
          if (found.readOnly) return;
          setBusy(true);
          try {
            await db.collection("users").doc(String(id)).delete();
            currentUsers = (currentUsers || []).filter((x) => String(x && x.id ? x.id : "") !== String(id));
            if (String(state.accountsRoleView || "resident") === "admin") {
              const me = auth && auth.currentUser ? auth.currentUser : null;
              const myEmail = me && me.email ? String(me.email || "").trim().toLowerCase() : "";
              const deletedEmail = String(found.username || found.email || "").trim().toLowerCase();
              if (myEmail && deletedEmail && myEmail === deletedEmail) {
                const exists = currentUsers.some((u) => String(u && (u.username || u.email) ? (u.username || u.email) : "").trim().toLowerCase() === myEmail);
                if (!exists) {
                  currentUsers.unshift({
                    id: "__auth_admin__",
                    communityId: "",
                    unit: "",
                    name: String(me.email || "—"),
                    username: String(me.email || ""),
                    role: "系統管理員",
                    email: String(me.email || ""),
                    phone: "",
                    address: "",
                    residentRoles: [],
                    residentRoleOther: "",
                    avatarDataUrl: "",
                    enabled: true,
                    category: "",
                    readOnly: true,
                  });
                }
              }
            }
            renderUserList();
          } catch {
          } finally {
            setBusy(false);
          }
          return;
        }

        const pageAccessBtn = e.target && e.target.closest ? e.target.closest("[data-page-access]") : null;
        if (pageAccessBtn) {
          const id = pageAccessBtn.getAttribute("data-page-access");
          const found = (currentUsers || []).find((x) => String(x.id || "") === String(id || ""));
          if (!found || found.readOnly) return;
          openPageAccessModal(found);
          return;
        }

        const inSwitch = e.target && e.target.closest ? e.target.closest(".switch") : null;
        if (inSwitch) return;
        const accountLeft = e.target && e.target.closest ? e.target.closest(".account-left") : null;
        if (!accountLeft) return;
        const accountItem = accountLeft.closest(".account-item");
        if (!accountItem) return;
        const detail = accountItem.querySelector(".account-detail-block");
        if (!detail) return;
        const willExpand = Boolean(detail.hidden);
        detail.hidden = !willExpand;
        accountItem.classList.toggle("expanded", willExpand);
        accountItem.setAttribute("aria-expanded", willExpand ? "true" : "false");
      });
    }
  }

  function renderCommunity() {
    const host = document.getElementById("content");
    host.innerHTML = "";
    const node = document.getElementById("tplCommunity").content.cloneNode(true);
    host.appendChild(node);

    const addBtn = document.getElementById("btnAddCommunity");
    const modal = document.getElementById("communityModal");
    const modalTitle = document.getElementById("communityModalTitle");
    const modalStatus = document.getElementById("communityModalStatus");
    const form = document.getElementById("communityModalForm");
    const inputName = document.getElementById("modal_c_name");
    const inputCode = document.getElementById("modal_c_code");
    const inputLevel = document.getElementById("modal_c_level");
    const inputArea = document.getElementById("modal_c_area");
    const imageInput = document.getElementById("communityImageInput");
    const imagePreview = document.getElementById("communityImagePreview");
    const imagePlaceholder = document.getElementById("communityImagePlaceholder");
    const imageUploader = document.getElementById("communityImageUploader");
    const submitBtn = document.getElementById("btnSubmitCommunityModal");
    const inputAddress = document.getElementById("modal_c_address");
    const inputLat = document.getElementById("modal_c_lat");
    const inputLng = document.getElementById("modal_c_lng");
    const inputRange = document.getElementById("modal_c_range");
    const btnLocate = document.getElementById("btnCommunityLocate");
    const mapHost = document.getElementById("communityMapPreview");
    const mapHint = document.getElementById("communityMapHint");
    const cancelBtn = document.getElementById("btnCancelCommunityModal");
    const closeBtn = document.getElementById("btnCloseCommunityModal");
    const backdrop = modal ? modal.querySelector("[data-modal-close]") : null;
    const unitModal = document.getElementById("unitModal");
    const unitForm = document.getElementById("unitModalForm");
    const tbody = document.getElementById("unitsTableBody");
    const unitStatus = document.getElementById("unitModalStatus");
    const unitTitleTextEl = document.getElementById("unitModalTitleText");
    const unitFeatureList = document.getElementById("unitFeatureList");
    const unitFeatureAll = document.getElementById("unitFeatureAll");
    const unitCloseBtn = document.getElementById("btnCloseUnitModal");
    const unitCancelBtn = document.getElementById("btnCancelUnitModal");
    const unitBackdrop = unitModal ? unitModal.querySelector("[data-modal-close]") : null;
    const aiModal = document.getElementById("aiConfigModal");
    const aiForm = document.getElementById("aiConfigForm");
    const aiStatus = document.getElementById("aiConfigStatus");
    const aiTitleTextEl = document.getElementById("aiConfigTitleText");
    const aiCommEl = document.getElementById("aiConfigComm");
    const aiCloseBtn = document.getElementById("btnCloseAiConfigModal");
    const aiCancelBtn = document.getElementById("btnCancelAiConfig");
    const aiBackdrop = aiModal ? aiModal.querySelector("[data-modal-close]") : null;

    const btnExport = document.getElementById("btnExportUnits");
    const btnImport = document.getElementById("btnImportUnits");
    const inputImport = document.getElementById("inputImportUnits");
    const btnAddRow = document.getElementById("btnAddUnitRow");

    let editCommunityId = "";
    let modalImageData = "";
    let modalImageFile = null;
    let detachKeydown = () => {};
    let unitCommunityId = "";
    let detachUnitKeydown = () => {};
    let unitActiveTab = "units";
    let unitConfigCache = null;
    let unitDrag = null;
    let aiCommunityId = "";
    let aiActiveTab = "standby";
    let detachAiKeydown = () => {};
    const isCommunityManagePage = String(state.currentPage || "community") === "community";

    if (addBtn) {
      addBtn.hidden = !isCommunityManagePage;
      addBtn.style.display = isCommunityManagePage ? "" : "none";
    }

    const createUnitRow = (u = {}) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><input type="text" class="u-id" value="${u.id || ""}" placeholder="戶號" /></td>
        <td><input type="text" class="u-address" value="${u.address || ""}" placeholder="地址" /></td>
        <td><input type="text" class="u-building" value="${u.building || ""}" placeholder="棟別" /></td>
        <td><input type="text" class="u-area" value="${u.area || ""}" placeholder="坪數" /></td>
        <td><input type="text" class="u-ownership" value="${u.ownership || ""}" placeholder="%" /></td>
        <td><div class="remove-row" title="刪除">&times;</div></td>
      `;
      tr.querySelector(".remove-row").onclick = () => {
        tr.remove();
        updateUnitHeaderCounts();
      };
      return tr;
    };

    const adminModules = [
      { id: "parcel", name: "包裹郵件" },
      { id: "visitor", name: "訪客登記" },
      { id: "residents", name: "住戶造冊" },
      { id: "facility", name: "設施預約" },
      { id: "bulletin", name: "公告系統" },
      { id: "live-meeting", name: "區大直播" },
      { id: "digital-signage", name: "電子看版" },
      { id: "parking", name: "綠色停車" },
      { id: "lane-recognize", name: "車道辨識" },
      { id: "parking-space", name: "車位管理" },
      { id: "company-support", name: "公司支援" },
      { id: "meter-reading", name: "抄表紀錄" },
      { id: "community-staff", name: "管理帳號" },
      { id: "suite", name: "套房專區" },
      { id: "finance", name: "財報系統" },
      { id: "checkin-vote", name: "報到投票" },
      { id: "assignments", name: "交辦事項" },
      { id: "duty", name: "勤務管理" },
      { id: "care", name: "關懷救護" },
      { id: "life", name: "生活服務" },
      { id: "clean", name: "清潔通報" },
      { id: "patrol-report", name: "巡邏通報" },
      { id: "activity", name: "社區活動" },
    ];

    const setImagePreview = (dataUrl) => {
      modalImageData = dataUrl || "";
      if (imagePreview) {
        imagePreview.src = modalImageData || "";
        imagePreview.style.display = modalImageData ? "block" : "none";
      }
      if (imagePlaceholder) imagePlaceholder.style.display = modalImageData ? "none" : "block";
    };

    const clearModalStatus = () => {
      if (!modalStatus) return;
      modalStatus.hidden = true;
      modalStatus.textContent = "";
      modalStatus.classList.remove("error");
    };

    const showModalError = (msg) => {
      if (!modalStatus) return;
      modalStatus.textContent = String(msg || "");
      modalStatus.hidden = false;
      modalStatus.classList.add("error");
      modalStatus.scrollIntoView({ block: "nearest" });
    };

    const showModalInfo = (msg) => {
      if (!modalStatus) return;
      modalStatus.textContent = String(msg || "");
      modalStatus.hidden = false;
      modalStatus.classList.remove("error");
      modalStatus.scrollIntoView({ block: "nearest" });
    };

    const fileToCompressedDataUrl = (file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("read-failed"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("image-decode-failed"));
        img.onload = () => {
          const srcW = img.naturalWidth || 0;
          const srcH = img.naturalHeight || 0;
          if (!srcW || !srcH) {
            reject(new Error("bad-image"));
            return;
          }
          const isPhotoType = /image\/jpeg/i.test(file && file.type ? String(file.type) : "");
          const sourceSizeBytes = file && typeof file.size === "number" ? file.size : 0;
          let maxEdge = 1024;
          if (sourceSizeBytes > 800 * 1024) maxEdge = 896;
          if (sourceSizeBytes > 1.2 * 1024 * 1024) maxEdge = 768;
          let targetW = srcW;
          let targetH = srcH;
          if (srcW > maxEdge || srcH > maxEdge) {
            const scale = Math.min(maxEdge / srcW, maxEdge / srcH);
            targetW = Math.max(1, Math.round(srcW * scale));
            targetH = Math.max(1, Math.round(srcH * scale));
          }
          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            reject(new Error("no-canvas"));
            return;
          }
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const MAX_BASE64_BYTES = 860 * 1024;
          const encodeCandidates = [];
          if (isPhotoType || sourceSizeBytes >= 250 * 1024) {
            encodeCandidates.push({ mime: "image/jpeg", quality: 0.85 });
            encodeCandidates.push({ mime: "image/jpeg", quality: 0.72 });
            encodeCandidates.push({ mime: "image/jpeg", quality: 0.58 });
            encodeCandidates.push({ mime: "image/jpeg", quality: 0.45 });
          } else {
            encodeCandidates.push({ mime: "image/png" });
            encodeCandidates.push({ mime: "image/jpeg", quality: 0.82 });
            encodeCandidates.push({ mime: "image/jpeg", quality: 0.68 });
            encodeCandidates.push({ mime: "image/jpeg", quality: 0.5 });
          }

          let best = "";
          for (const cand of encodeCandidates) {
            try {
              const dataUrl = cand.quality !== undefined
                ? canvas.toDataURL(cand.mime, cand.quality)
                : canvas.toDataURL(cand.mime);
              if (dataUrl && typeof dataUrl === "string" && dataUrl.length > 100) {
                best = dataUrl;
                const payloadLen = Math.round((Math.max(0, dataUrl.length - (dataUrl.indexOf(",") + 1))) * 3 / 4);
                if (payloadLen <= MAX_BASE64_BYTES) break;
              }
            } catch (_) {}
          }
          if (!best) {
            reject(new Error("encode-failed"));
            return;
          }
          resolve(best);
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });

    /* ---- 社區定位與打卡範圍地圖預覽 ---- */
    const RANGE_DEFAULT = 50;
    let cMap = null;
    let cMarker = null;
    let cCircle = null;
    let addrGeoSuppress = false;
    let addrGeoTimer = 0;
    let addrGeoSeq = 0;

    const readCoordInputs = () => {
      const lat = parseFloat(inputLat ? inputLat.value : "");
      const lng = parseFloat(inputLng ? inputLng.value : "");
      const r = parseFloat(inputRange ? inputRange.value : "");
      return {
        lat,
        lng,
        hasCoord:
          Number.isFinite(lat) && Number.isFinite(lng) &&
          Math.abs(lat) <= 90 && Math.abs(lng) <= 180,
        range: Number.isFinite(r) && r > 0 ? r : RANGE_DEFAULT,
      };
    };

    const ensureCommunityMap = () => {
      if (cMap || !mapHost || typeof L === "undefined") return cMap;
      cMap = L.map(mapHost, { zoomControl: true, scrollWheelZoom: false });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap",
      }).addTo(cMap);
      cMap.setView([25.033, 121.5654], 16);
      return cMap;
    };

    const updateCommunityMap = (opts) => {
      if (!ensureCommunityMap()) return;
      const { lat, lng, hasCoord, range } = readCoordInputs();
      if (!hasCoord) {
        if (cMarker) { cMap.removeLayer(cMarker); cMarker = null; }
        if (cCircle) { cMap.removeLayer(cCircle); cCircle = null; }
        if (mapHint) mapHint.textContent = "輸入座標、按「使用目前位置」，或拖曳地圖紅點以設定位置。";
        return;
      }
      const center = [lat, lng];
      if (!cMarker) {
        cMarker = L.marker(center, {
          draggable: true,
          autoPan: true,
          keyboard: false,
          icon: L.divIcon({
            className: "",
            html: '<div style="width:20px;height:20px;border-radius:50%;background:#d32f2f;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);box-sizing:border-box;"></div>',
            iconSize: [20, 20],
            iconAnchor: [10, 10],
          }),
        }).addTo(cMap);
        cMarker.on("drag", (e) => {
          if (cCircle) cCircle.setLatLng(e.target.getLatLng());
        });
        cMarker.on("dragend", (e) => {
          const p = e.target.getLatLng();
          const nlat = +p.lat.toFixed(6);
          const nlng = +p.lng.toFixed(6);
          if (inputLat) inputLat.value = String(nlat);
          if (inputLng) inputLng.value = String(nlng);
          if (cCircle) cCircle.setLatLng([nlat, nlng]);
          if (mapHint) {
            mapHint.textContent = `打卡範圍半徑 ${readCoordInputs().range} 公尺；座標 ${nlat}, ${nlng}（拖曳調整後按「儲存」生效）`;
          }
        });
      } else {
        cMarker.setLatLng(center);
      }
      if (!cCircle) {
        cCircle = L.circle(center, {
          radius: range, color: "#d32f2f", fillColor: "#d32f2f", fillOpacity: 0.12, weight: 1.5,
        }).addTo(cMap);
      } else {
        cCircle.setLatLng(center);
        cCircle.setRadius(range);
      }
      if (!opts || opts.fit !== false) {
        cMap.fitBounds(cCircle.getBounds().pad(0.35), { animate: false });
      }
      if (mapHint) {
        mapHint.textContent = `打卡範圍半徑 ${range} 公尺；座標 ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      }
    };

    const syncCommunityMap = () => {
      updateCommunityMap();
      requestAnimationFrame(() => {
        try { cMap.invalidateSize(); updateCommunityMap(); } catch (_) {}
      });
    };

    [inputLat, inputLng, inputRange].forEach((el) => {
      if (el) el.addEventListener("input", () => updateCommunityMap());
    });

    if (btnLocate) {
      btnLocate.addEventListener("click", () => {
        if (!navigator.geolocation) {
          if (mapHint) mapHint.textContent = "此裝置不支援定位功能，請手動輸入座標。";
          return;
        }
        const original = btnLocate.textContent;
        btnLocate.disabled = true;
        btnLocate.textContent = "定位中...";
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            const lat = +pos.coords.latitude.toFixed(6);
            const lng = +pos.coords.longitude.toFixed(6);
            if (inputLat) inputLat.value = String(lat);
            if (inputLng) inputLng.value = String(lng);
            updateCommunityMap();
            if (inputAddress && !String(inputAddress.value || "").trim()) {
              try {
                const res = await fetch(
                  `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&accept-language=zh-TW`
                );
                const j = await res.json();
                if (j && j.display_name) {
                  addrGeoSuppress = true;
                  inputAddress.value = j.display_name;
                  addrGeoSuppress = false;
                }
              } catch (_) {}
            }
            btnLocate.disabled = false;
            btnLocate.textContent = original;
          },
          () => {
            if (mapHint) mapHint.textContent = "定位失敗，請確認已允許定位權限或手動輸入座標。";
            btnLocate.disabled = false;
            btnLocate.textContent = original;
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
      });
    }

    const buildAddressCandidates = (raw) => {
      const q = String(raw || "").trim();
      const list = [];
      const push = (s) => {
        const t = String(s || "").trim();
        if (t && !list.includes(t)) list.push(t);
      };
      push(q);
      // 移除門牌號（例：1號、436號、12之3號）
      push(q.replace(/[\d０-９]+(?:之[\d０-９]+)?號.*$/, ""));
      // 移除巷弄（例：5巷3弄）
      push(q.replace(/[\d０-９]+(?:巷|弄).*$/, ""));
      // 只保留到「市/縣 + 區/鄉/鎮/市」
      const m = q.match(/^(.*?[市縣].*?[區鄉鎮市])/);
      if (m) push(m[1]);
      return list;
    };

    const geocodeAddress = async () => {
      if (!inputAddress) return;
      const raw = String(inputAddress.value || "").trim();
      if (!raw) return;
      const seq = ++addrGeoSeq;
      if (mapHint) mapHint.textContent = "地址定位中...";
      const candidates = buildAddressCandidates(raw);
      let hit = null;
      for (const c of candidates) {
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=tw&accept-language=zh-TW&q=${encodeURIComponent(c)}`
          );
          if (seq !== addrGeoSeq) return;
          const arr = await res.json();
          if (Array.isArray(arr) && arr[0]) { hit = arr[0]; break; }
        } catch (_) {
          // 續試下一個候選字串
        }
      }
      if (seq !== addrGeoSeq) return;
      if (!hit) {
        if (mapHint) mapHint.textContent = "找不到此地址的座標，請確認地址或手動輸入座標。";
        return;
      }
      const lat = +Number(hit.lat).toFixed(6);
      const lng = +Number(hit.lon).toFixed(6);
      if (inputLat) inputLat.value = String(lat);
      if (inputLng) inputLng.value = String(lng);
      updateCommunityMap();
    };

    if (inputAddress) {
      inputAddress.addEventListener("input", () => {
        if (addrGeoSuppress) return;
        window.clearTimeout(addrGeoTimer);
        addrGeoTimer = window.setTimeout(geocodeAddress, 700);
      });
      inputAddress.addEventListener("change", () => {
        if (addrGeoSuppress) return;
        window.clearTimeout(addrGeoTimer);
        geocodeAddress();
      });
    }

    const closeModal = () => {
      if (!modal) return;
      modal.hidden = true;
      editCommunityId = "";
      if (cMarker) { cMap.removeLayer(cMarker); cMarker = null; }
      if (cCircle) { cMap.removeLayer(cCircle); cCircle = null; }
      if (mapHint) mapHint.textContent = "輸入座標、按「使用目前位置」，或拖曳地圖紅點以設定位置。";
      modalImageFile = null;
      setImagePreview("");
      clearModalStatus();
      if (form) form.reset();
      if (imageInput) imageInput.value = "";
      detachKeydown();
      detachKeydown = () => {};
    };

    const openModal = (mode, community) => {
      if (!modal) return;
      editCommunityId = mode === "edit" && community ? String(community.id || "") : "";
      if (modalTitle) modalTitle.textContent = mode === "edit" ? "編輯社區" : "新增社區";
      if (submitBtn) submitBtn.textContent = mode === "edit" ? "儲存" : "建立";
      clearModalStatus();
      if (inputName) inputName.value = mode === "edit" && community ? String(community.name || "") : "";
      if (inputCode) inputCode.value = mode === "edit" && community ? String(community.username || "") : "";
      if (inputLevel) inputLevel.value = mode === "edit" && community ? String(community.level || "銅") : "銅";
      if (inputArea) inputArea.value = mode === "edit" && community ? String(community.area || "台北") : "台北";
      if (inputAddress) inputAddress.value = mode === "edit" && community ? String(community.address || "") : "";
      const cLat = mode === "edit" && community && community.latitude != null ? String(community.latitude) : "";
      const cLng = mode === "edit" && community && community.longitude != null ? String(community.longitude) : "";
      if (inputLat) inputLat.value = cLat;
      if (inputLng) inputLng.value = cLng;
      if (inputRange) inputRange.value = mode === "edit" && community && community.checkinRange != null ? String(community.checkinRange) : String(RANGE_DEFAULT);
      modalImageFile = null;
      if (imageInput) imageInput.value = "";
      setImagePreview(mode === "edit" && community ? String(community.imageDataUrl || "") : "");
      modal.hidden = false;

      const onKeyDown = (e) => {
        if (e.key === "Escape") closeModal();
      };
      document.addEventListener("keydown", onKeyDown);
      detachKeydown = () => document.removeEventListener("keydown", onKeyDown);

      requestAnimationFrame(() => {
        if (inputName) inputName.focus();
        syncCommunityMap();
      });
    };

    const levelBadgeHtml = (level) => {
      const lv = String(level || "銅");
      const safe = lv === "金" || lv === "銀" || lv === "銅" ? lv : "銅";
      return `
        <div class="level-badge" data-level="${safe}" aria-label="社區級別：${safe}">
          <svg class="level-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2" opacity="0.9"></circle>
            <path d="M12 7.5l1.3 2.7 3 .4-2.2 2.1.5 3-2.6-1.4-2.6 1.4.5-3-2.2-2.1 3-.4L12 7.5z" fill="currentColor" opacity="0.85"></path>
          </svg>
          <span>${safe}</span>
        </div>
      `.trim();
    };

    const renderCommunityList = () => {
      const d = loadAccounts();
      const cList = document.getElementById("communityList");
      const searchEl = document.getElementById("c_search");
      const kw = String((searchEl && searchEl.value) || "").trim().toLowerCase();
      const all = d.communities || []; // 显示所有社区，不再按区域筛选
      // 關鍵字篩選：社區編號／名稱／區域
      const list = (kw
        ? all.filter((c) => [c.username, c.name, c.area]
            .map((v) => String(v || "").toLowerCase())
            .some((t) => t.includes(kw)))
        : all.slice()
      ).sort((a, b) => String((a && a.username) || "")
        .localeCompare(String((b && b.username) || ""), "zh-Hant", { numeric: true }));
      cList.innerHTML = list.map((c) => {
        if (!isCommunityManagePage) {
          return `
            <div class="item community-item">
              <div class="community-row1">
                <div class="community-row1-left">
                  <div class="community-thumb">
                    ${c.imageDataUrl ? `<img src="${c.imageDataUrl}" alt="社區圖片">` : `<div class="fallback">2:1</div>`}
                  </div>
                  <div class="community-area">${c.area || "台北"}</div>
                  <div class="community-code">${c.username}</div>
                  <div class="community-name">${c.name}</div>
                </div>
              </div>
            </div>
          `.trim();
        }

        return `
          <div class="item community-item">
            <div class="community-row1">
              <div class="community-row1-left">
                <div class="community-thumb">
                  ${c.imageDataUrl ? `<img src="${c.imageDataUrl}" alt="社區圖片">` : `<div class="fallback">2:1</div>`}
                </div>
                <div class="community-area">${c.area || "台北"}</div>
                <div class="community-code">${c.username}</div>
                <div class="community-name">${c.name}</div>
              </div>
            </div>
            <div class="community-row2">
              <div class="community-meta meta">
                <div class="switch-label">${c.enabled ? "啟用" : "停用"}</div>
                <label class="switch">
                  <input type="checkbox" data-toggle-community="${c.id}" ${c.enabled ? "checked" : ""} />
                  <span class="slider"></span>
                </label>
                ${levelBadgeHtml(c.level)}
              </div>
              <div class="community-actions">
                <button class="icon-btn" type="button" data-go-admin="${c.id}" aria-label="前往社區後台" title="前往社區後台">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4.5 10.3 12 5.7l7.5 4.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                    <path d="M6.2 10.3V19h11.6v-8.7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                    <path d="M9 19v-5.3h6V19" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </button>
                <button class="icon-btn" type="button" data-go-member="${c.id}" aria-label="前往住戶前台" title="前往住戶前台">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Z" stroke="currentColor" stroke-width="1.7"/>
                    <path d="M4 20a8 8 0 0 1 16 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
                <button class="icon-btn" type="button" data-go-board="${c.id}" aria-label="前往看板" title="前往看板">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="4" y="5" width="16" height="11" rx="2" stroke="currentColor" stroke-width="1.7"/>
                    <path d="M9 19h6M12 16v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
                <button class="icon-btn" type="button" data-go-table="${c.id}" aria-label="前往桌板" title="前往桌板">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="5" y="4.5" width="14" height="15" rx="2" stroke="currentColor" stroke-width="1.7"/>
                    <path d="M9 9h6M9 13h6M9 17h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
                <button class="icon-btn" type="button" data-go-shop="${c.id}" aria-label="前往商店" title="前往商店">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M5 9h14l-1 10a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 9Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                    <path d="M9 9V7a3 3 0 0 1 6 0v2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
                <button class="icon-btn" type="button" data-ai-community="${c.id}" aria-label="AI 客服頁面設定" title="AI 客服頁面設定">
                  <span class="ai-ic">AI</span>
                </button>
                <button class="icon-btn" type="button" data-course-community="${c.id}" aria-label="課程" title="課程">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M12 4.5 3 8.5l9 4 9-4-9-4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                    <path d="M6.5 10.6V15c0 1.4 2.5 2.6 5.5 2.6s5.5-1.2 5.5-2.6v-4.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
                    <path d="M21 8.5v5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
                <button class="icon-btn" type="button" data-units-community="${c.id}" aria-label="設定" title="設定">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" stroke="currentColor" stroke-width="1.7"/>
                    <path d="M19.2 12a7.2 7.2 0 0 0-.1-1.1l2-1.6-1.8-3.1-2.5 1a7.2 7.2 0 0 0-1.9-1.1l-.4-2.7H9.5l-.4 2.7a7.2 7.2 0 0 0-1.9 1.1l-2.5-1-1.8 3.1 2 1.6A7.2 7.2 0 0 0 4.8 12c0 .4 0 .7.1 1.1l-2 1.6 1.8 3.1 2.5-1a7.2 7.2 0 0 0 1.9 1.1l.4 2.7h5l.4-2.7a7.2 7.2 0 0 0 1.9-1.1l2.5 1 1.8-3.1-2-1.6c.1-.4.1-.7.1-1.1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" opacity="0.8"/>
                  </svg>
                </button>
                <button class="icon-btn" type="button" data-edit-community="${c.id}" aria-label="編輯" title="編輯">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M4 20h4l10.5-10.5a2 2 0 0 0 0-2.8l-.2-.2a2 2 0 0 0-2.8 0L5 17v3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                    <path d="M13.5 6.5 17.5 10.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
                <button class="icon-btn danger" type="button" data-delete-community="${c.id}" aria-label="刪除" title="刪除">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M9 4h6l1 2h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                    <path d="M6 6h12l-1 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 6Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                    <path d="M10 11v6M14 11v6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  </svg>
                </button>
              </div>
            </div>
          </div>
        `.trim();
      }).join("") || `<div class="status">${kw ? "查無符合的社區。" : "尚無社區資料。"}</div>`;

      if (!isCommunityManagePage) return;

      cList.querySelectorAll("[data-toggle-community]").forEach((input) => {
        input.addEventListener("change", async () => {
          const id = input.getAttribute("data-toggle-community");
          if (!id) return;
          setBusy(true);
          try {
            await db.collection("communities").doc(String(id)).set(
              { enabled: Boolean(input.checked), updatedAt: FieldValue.serverTimestamp() },
              { merge: true }
            );
            await reloadCommunities();
            refresh();
          } catch {
          } finally {
            setBusy(false);
          }
        });
      });

      cList.querySelectorAll("[data-edit-community]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-edit-community");
          const c = (state.communities || []).find((x) => x && String(x.id || "") === String(id || ""));
          if (!c) return;
          setActiveCommunityId(id);
          openModal("edit", c);
        });
      });

      cList.querySelectorAll("[data-units-community]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-units-community");
          const c = (state.communities || []).find((x) => x && String(x.id || "") === String(id || ""));
          if (!id || !c) return;
          setActiveCommunityId(id);
          openUnitModal(c);
        });
      });

      cList.querySelectorAll("[data-ai-community]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-ai-community");
          const c = (state.communities || []).find((x) => x && String(x.id || "") === String(id || ""));
          if (!id || !c) return;
          setActiveCommunityId(id);
          openAiConfigModal(c);
        });
      });

      cList.querySelectorAll("[data-course-community]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-course-community");
          const c = (state.communities || []).find((x) => x && String(x.id || "") === String(id || ""));
          if (!id || !c) return;
          setActiveCommunityId(id);
          if (window.NwCourse && typeof window.NwCourse.openManager === "function") {
            window.NwCourse.openManager(id, c.name || "");
          } else {
            alert("課程模組載入失敗，請重新整理。");
          }
        });
      });

      const bindRoleEntryButton = (selector, attrName, view) => {
        cList.querySelectorAll(selector).forEach((btn) => {
          btn.addEventListener("click", () => {
            const id = btn.getAttribute(attrName);
            const c = (state.communities || []).find((x) => x && String(x.id || "") === String(id || ""));
            if (!id || !c) return;
            const key = String(c.username || c.id || "").trim();
            if (!key) return;
            try { sessionStorage.setItem("csp_last_cid", key); } catch {}
            try { sessionStorage.setItem("csp_role", getAccountRoleMeta(view).sessionRole); } catch {}
            try { sessionStorage.setItem("csp_sysadmin", "1"); } catch {}
            location.href = buildRoleTargetUrl(view, key);
          });
        });
      };

      bindRoleEntryButton("[data-go-admin]", "data-go-admin", "community");
      bindRoleEntryButton("[data-go-member]", "data-go-member", "resident");
      bindRoleEntryButton("[data-go-board]", "data-go-board", "board");
      bindRoleEntryButton("[data-go-table]", "data-go-table", "table");
      bindRoleEntryButton("[data-go-shop]", "data-go-shop", "shop");

      cList.querySelectorAll("[data-delete-community]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.getAttribute("data-delete-community");
          if (!id) return;
          const target = (state.communities || []).find((c) => String(c?.id || "") === String(id)) || null;
          const ok = await (window.nwConfirm ? window.nwConfirm({
            title: "確認刪除",
            message: `確定要刪除「${target ? String(target.name || id) : id}」？此操作無法復原。`,
            okText: "刪除",
            cancelText: "取消",
            danger: true,
          }) : Promise.resolve(window.confirm("確定要刪除？此操作無法復原。")));
          if (!ok) return;
          setBusy(true);
          try {
            await db.collection("communities").doc(String(id)).delete();
            if (localStorage.getItem(STORAGE_ACTIVE_COMMUNITY) === String(id)) {
              localStorage.removeItem(STORAGE_ACTIVE_COMMUNITY);
            }
            await reloadCommunities();
            refresh();
          } catch {
          } finally {
            setBusy(false);
          }
        });
      });
    };

    const refresh = () => {
      const d = loadAccounts();
      const currentId = loadActiveCommunityId(d);

      renderCommunityList();
      setActiveCommunityId(currentId);
    };

    if (addBtn) addBtn.addEventListener("click", () => openModal("create"));
    const communitySearchEl = document.getElementById("c_search");
    if (communitySearchEl) communitySearchEl.addEventListener("input", renderCommunityList);
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (backdrop) backdrop.addEventListener("click", closeModal);

    const clearUnitStatus = () => {
      if (!unitStatus) return;
      unitStatus.hidden = true;
      unitStatus.textContent = "";
      unitStatus.classList.remove("error");
    };

    const showUnitError = (msg) => {
      if (!unitStatus) return;
      unitStatus.hidden = false;
      unitStatus.textContent = String(msg || "");
      unitStatus.classList.add("error");
      unitStatus.scrollIntoView({ block: "nearest" });
    };

    const showUnitInfo = (msg) => {
      if (!unitStatus) return;
      unitStatus.hidden = false;
      unitStatus.textContent = String(msg || "");
      unitStatus.classList.remove("error");
      unitStatus.scrollIntoView({ block: "nearest" });
    };

    const resetRowDBtn = document.getElementById("btnResetRowDButtons");
    if (resetRowDBtn && !resetRowDBtn._bound) {
      resetRowDBtn._bound = true;
      resetRowDBtn.addEventListener("click", async () => {
        if (!unitModal || unitModal.hidden) return;
        const ok = await (window.nwConfirm ? window.nwConfirm({
          title: "確認重置",
          message: "確定要將「社區服務」12 個按鈕恢復為預設值？此操作會覆蓋目前畫面中的設定，需點擊「儲存」後才會寫入社區。",
          okText: "重置",
          cancelText: "取消",
          danger: true,
        }) : Promise.resolve(window.confirm("確定要重置「社區服務」按鈕設定？")));
        if (!ok) return;
        unitConfigCache = unitConfigCache && typeof unitConfigCache === "object" ? unitConfigCache : {};
        unitConfigCache.rowDButtons = defaultRowDButtons.map((b) => ({ ...b }));
        renderRowButtonSettings("rowDButtonList", "rowDButtons", defaultRowDButtons);
        showUnitInfo("已重置「社區服務」按鈕設定（尚未儲存）。");
      });
    }

    const setActiveUnitTab = (tabId) => {
      const validTabs = ["units", "features", "row-a", "row-b", "row-d", "row-f", "service", "ads", "committee"];
      const next = validTabs.includes(tabId) ? tabId : "units";
      unitActiveTab = next;
      if (!unitModal) return;
      const btns = unitModal.querySelectorAll("[data-unit-tab]");
      btns.forEach((b) => {
        const id = String(b.getAttribute("data-unit-tab") || "");
        b.setAttribute("aria-selected", id === next ? "true" : "false");
      });
      const panels = unitModal.querySelectorAll("[data-unit-panel]");
      panels.forEach((p) => {
        const id = String(p.getAttribute("data-unit-panel") || "");
        p.hidden = id !== next;
      });
      if (next === "features") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "功能列表";
      } else if (next === "row-a") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "圖覽設定";
      } else if (next === "row-b") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "呼叫設定";
      } else if (next === "row-d") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "社紐設定";
      } else if (next === "row-f") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "生紐設定";
      } else if (next === "service") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "客服設定";
      } else if (next === "ads") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "廣告設定";
      } else if (next === "committee") {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "委員設定";
      } else {
        if (unitTitleTextEl) unitTitleTextEl.textContent = "戶號列表";
      }
      updateUnitHeaderCounts();
    };

    const updateUnitHeaderCounts = () => {
      const summary = document.getElementById("unitTotalsSummary");
      if (unitActiveTab === "features") {
        if (summary) summary.hidden = true;
        return;
      }
      if (summary) summary.hidden = false;
      if (!tbody) return;

      const rows = Array.from(tbody.querySelectorAll("tr"));
      let totalUnits = 0;
      let totalArea = 0;
      let totalOwnership = 0;

      rows.forEach(tr => {
        const id = tr.querySelector(".u-id").value.trim();
        if (!id) return;
        totalUnits++;
        
        const area = parseFloat(tr.querySelector(".u-area").value) || 0;
        const ownership = parseFloat(tr.querySelector(".u-ownership").value) || 0;
        
        totalArea += area;
        totalOwnership += ownership;
      });

      const elUnits = document.getElementById("totalUnitsCount");
      const elArea = document.getElementById("totalAreaSum");
      const elOwnership = document.getElementById("totalOwnershipSum");

      if (elUnits) elUnits.textContent = `總戶數：${totalUnits}`;
      if (elArea) elArea.textContent = `總坪數：${totalArea.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
      if (elOwnership) elOwnership.textContent = `總比例：${totalOwnership.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 4 })}%`;
    };

    const getFeatureOrderFromDom = () => {
      if (!unitFeatureList) return adminModules.map((m) => m.id);
      const ids = Array.from(unitFeatureList.querySelectorAll("label.check[data-feature-row] input[data-feature-id]"))
        .map((el) => String(el.getAttribute("data-feature-id") || "").trim())
        .filter(Boolean);
      const used = new Set();
      const out = [];
      ids.forEach((id) => {
        if (used.has(id)) return;
        used.add(id);
        out.push(id);
      });
      adminModules.forEach((m) => {
        if (used.has(m.id)) return;
        used.add(m.id);
        out.push(m.id);
      });
      return out;
    };

    const updateUnitSelectAllState = () => {
      if (!unitFeatureAll || !unitFeatureList) return;
      const boxes = Array.from(unitFeatureList.querySelectorAll("input[data-feature-id]"));
      const total = boxes.length;
      const checked = boxes.filter((x) => x && x.checked).length;
      if (!total) return;
      unitFeatureAll.indeterminate = checked > 0 && checked < total;
      unitFeatureAll.checked = checked === total;
    };

    const loadUnitConfig = async (communityId) => {
      try {
        const doc = await configDocRef(communityId).get();
        return doc && doc.exists ? (doc.data() || {}) : {};
      } catch {
        return {};
      }
    };

    const renderUnitFeatureList = (cfg) => {
      if (!unitFeatureList) return;
      const cbtn = cfg && cfg.communityButtons ? cfg.communityButtons : {};
      const savedOrder = Array.isArray(cfg && cfg.communityButtonsOrder) ? cfg.communityButtonsOrder : [];
      const map = new Map(adminModules.map((m) => [String(m.id), m]));
      const used = new Set();
      const ordered = [];
      savedOrder.forEach((id) => {
        const key = String(id || "").trim();
        if (!key || used.has(key)) return;
        const m = map.get(key);
        if (!m) return;
        used.add(key);
        ordered.push(m);
      });
      adminModules.forEach((m) => {
        if (used.has(m.id)) return;
        used.add(m.id);
        ordered.push(m);
      });
      unitFeatureList.innerHTML = ordered.map((m) => {
        const v = cbtn && cbtn[m.id] ? cbtn[m.id] : null;
        const checked = !v || v.enabled !== false;
        return `<label class="check" data-feature-row="1"><input type="checkbox" data-feature-id="${m.id}" ${checked ? "checked" : ""} />${m.name}</label>`;
      }).join("");
      updateUnitHeaderCounts();
      updateUnitSelectAllState();
    };

    const renderRowAImageSettings = (cfg) => {
      const container = document.getElementById("rowAImageList");
      if (!container) return;
      const images = Array.isArray(cfg && cfg.rowAImages) ? cfg.rowAImages : [];
      const intervalInput = document.getElementById("modal_rowa_interval");
      if (intervalInput) intervalInput.value = cfg && cfg.rowAInterval ? cfg.rowAInterval : 5;

      let html = "";
      for (let i = 0; i < 8; i++) {
        const v = images[i] || { url: "", data: "" };
        html += `
          <div class="image-slot" data-slot-index="${i}">
            <div class="slot-preview" id="slot_preview_${i}">
              ${v.data || v.url ? `<img src="${v.data || v.url}" />` : "<span>8:3</span>"}
            </div>
            <div class="slot-inputs">
              <div class="slot-actions">
                <input type="text" placeholder="輸入圖片網址" value="${v.url || ""}" data-slot-url="${i}" />
                <button class="btn btn-sm" type="button" data-slot-upload="${i}">上傳</button>
                <input type="file" accept="image/*" hidden data-slot-file="${i}" />
                <button class="btn btn-sm danger" type="button" data-slot-clear="${i}">清除</button>
              </div>
            </div>
          </div>
        `;
      }
      container.innerHTML = html;

      for (let i = 0; i < 8; i++) {
        const v = images[i] || { url: "", data: "" };
        const preview = document.getElementById(`slot_preview_${i}`);
        if (preview && v.data) preview._slotData = v.data;
      }

      container.querySelectorAll("[data-slot-upload]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-slot-upload");
          container.querySelector(`[data-slot-file="${idx}"]`).click();
        });
      });

      container.querySelectorAll("[data-slot-file]").forEach(input => {
        input.addEventListener("change", async () => {
          const idx = input.getAttribute("data-slot-file");
          const file = input.files[0];
          if (!file) return;
          try {
            const dataUrl = await fileToCompressedDataUrl(file);
            const preview = document.getElementById(`slot_preview_${idx}`);
            preview.innerHTML = `<img src="${dataUrl}" />`;
            preview._slotData = dataUrl;
            preview.removeAttribute("data-slot-data");
          } catch (err) {
            console.error(err);
          }
        });
      });

      container.querySelectorAll("[data-slot-clear]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-slot-clear");
          const preview = document.getElementById(`slot_preview_${idx}`);
          preview.innerHTML = "<span>8:3</span>";
          delete preview._slotData;
          preview.removeAttribute("data-slot-data");
          container.querySelector(`[data-slot-url="${idx}"]`).value = "";
        });
      });
      
      container.querySelectorAll("[data-slot-url]").forEach(input => {
        input.addEventListener("input", () => {
          const idx = input.getAttribute("data-slot-url");
          const url = input.value.trim();
          const preview = document.getElementById(`slot_preview_${idx}`);
          const slotData = preview ? (preview._slotData || preview.getAttribute("data-slot-data") || "") : "";
          if (url) {
            preview.innerHTML = `<img src="${url}" />`;
          } else if (slotData) {
            preview.innerHTML = `<img src="${slotData}" />`;
          } else {
            preview.innerHTML = "<span>8:3</span>";
          }
        });
      });
    };

    const renderRowButtonSettings = (containerId, storeKey, defaultButtons) => {
      const container = document.getElementById(containerId);
      if (!container) return;
      const cfg = unitConfigCache || {};
      const savedButtonsRaw = Array.isArray(cfg[storeKey]) ? cfg[storeKey] : [];
      const savedButtons = storeKey === "rowDButtons" && isLegacyRowDButtons(savedButtonsRaw) ? [] : savedButtonsRaw;

      // 內部連結選項
      const internalLinks = [
        { value: "parcel.html", label: "包裹郵件" },
        { value: "vote-member.html", label: "線上投票" },
        { value: "facility.html", label: "公設預約" },
        { value: "bulletin-community.html", label: "社區園地" },
        { value: "bulletin-finance.html", label: "財務報表" },
        { value: "bulletin-meeting.html", label: "會議記錄" },
        { value: "bulletin-repair.html", label: "修繕報告" },
        { value: "number-list.html", label: "抄表紀錄" }
      ];

      const buttonCount = Array.isArray(defaultButtons) ? defaultButtons.length : 0;
      const defaultByIcon = new Map(
        defaultButtons.map((b) => [String((b && b.icon) || "").trim(), b]).filter(([k]) => Boolean(k))
      );
      const defaultByName = new Map(
        defaultButtons.map((b) => [String((b && b.name) || "").trim(), b]).filter(([k]) => Boolean(k))
      );
      const resolveDefaultButton = (b, idx) => {
        const nameKey = String((b && b.name) || "").trim();
        const iconKey = String((b && b.icon) || "").trim();
        return defaultByIcon.get(iconKey) || defaultByName.get(nameKey) || defaultButtons[idx] || { name: "", icon: "", url: "#", openExternal: false };
      };

      let html = "";
      for (let i = 0; i < buttonCount; i++) {
        const saved = savedButtons[i];
        const def = resolveDefaultButton(saved || defaultButtons[i], i);
        
        // 使用保存的數據，但確保 name 和 icon 總是有值
        const b = saved ? {
          ...saved,
          name: saved.name || def.name,
          icon: saved.icon || def.icon,
          url: saved.url || def.url,
          openExternal: typeof saved.openExternal === "boolean" ? saved.openExternal : Boolean(def.openExternal),
        } : { ...def };
        
        const displayName = b.name || def.name || "";
        
        // 檢查是否為內部連結
        const isInternalLink = internalLinks.some(link => link.value === b.url);
        const selectedInternalValue = isInternalLink ? b.url : "";
        
        html += `
          <div class="button-slot" data-slot-index="${i}" draggable="true">
            <div class="btn-slot-preview" id="${containerId}_preview_${i}">
              ${b.data || b.icon ? `<img src="${b.data || b.icon}" />` : "<span>圖</span>"}
            </div>
            <div class="btn-slot-inputs">
              <div class="btn-slot-row">
                <label>按鈕名稱</label>
                <input type="text" value="${displayName}" data-btn-name="${i}" placeholder="${def.name || ""}" />
              </div>
              <div class="btn-slot-row">
                <label>連結網址</label>
                <div class="url-with-check">
                  <select data-btn-internal="${i}">
                    <option value="">自訂連結</option>
                    ${internalLinks.map(link => `<option value="${link.value}" ${selectedInternalValue === link.value ? "selected" : ""}>${link.label}</option>`).join("")}
                  </select>
                  <input type="text" value="${b.url || ""}" placeholder="#" data-btn-url="${i}" ${isInternalLink ? "disabled" : ""} />
                  <label class="check-inline">
                    <input type="checkbox" data-btn-external="${i}" ${b.openExternal ? "checked" : ""} />
                    <span>另開</span>
                  </label>
                </div>
              </div>
              <div class="btn-slot-actions">
                <input type="text" placeholder="圖片網址" value="${b.icon && !b.icon.startsWith('photo/') ? b.icon : ''}" data-btn-icon="${i}" />
                <button class="btn btn-sm" type="button" data-btn-upload="${i}">上傳</button>
                <input type="file" accept="image/*" hidden data-btn-file="${i}" />
                <button class="btn btn-sm danger" type="button" data-btn-clear="${i}">清除</button>
              </div>
            </div>
          </div>
        `;
      }
      container.innerHTML = html;

      for (let i = 0; i < buttonCount; i++) {
        const saved = savedButtons[i];
        const def = resolveDefaultButton(saved || defaultButtons[i], i);
        const b = saved ? {
          ...saved,
          name: saved.name || def.name,
          icon: saved.icon || def.icon,
          url: saved.url || def.url,
          openExternal: typeof saved.openExternal === "boolean" ? saved.openExternal : Boolean(def.openExternal),
        } : { ...def };
        const preview = document.getElementById(`${containerId}_preview_${i}`);
        if (preview && b && b.data) preview._slotData = b.data;
      }

      // Bind events for internal link select
      container.querySelectorAll("[data-btn-internal]").forEach(select => {
        select.addEventListener("change", () => {
          const idx = select.getAttribute("data-btn-internal");
          const urlInput = container.querySelector(`[data-btn-url="${idx}"]`);
          const selectedValue = select.value;
          
          if (selectedValue) {
            urlInput.value = selectedValue;
            urlInput.disabled = true;
          } else {
            urlInput.value = "";
            urlInput.disabled = false;
          }
        });
      });

      // Bind events
      container.querySelectorAll("[data-btn-upload]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-btn-upload");
          container.querySelector(`[data-btn-file="${idx}"]`).click();
        });
      });

      container.querySelectorAll("[data-btn-file]").forEach(input => {
        input.addEventListener("change", async () => {
          const idx = input.getAttribute("data-btn-file");
          const file = input.files[0];
          if (!file) return;
          try {
            const dataUrl = await fileToCompressedDataUrl(file);
            const preview = document.getElementById(`${containerId}_preview_${idx}`);
            preview.innerHTML = `<img src="${dataUrl}" />`;
            preview._slotData = dataUrl;
            preview.removeAttribute("data-slot-data");
          } catch (err) {
            console.error(err);
          }
        });
      });

      container.querySelectorAll("[data-btn-clear]").forEach(btn => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-btn-clear");
          const preview = document.getElementById(`${containerId}_preview_${idx}`);
          const current = (() => {
            const name = container.querySelector(`[data-btn-name="${idx}"]`)?.value || "";
            const imgSrc = preview && preview.querySelector ? (preview.querySelector("img")?.getAttribute("src") || "") : "";
            return { name, icon: imgSrc };
          })();
          const def = resolveDefaultButton(current, parseInt(idx, 10));
          preview.innerHTML = def.icon ? `<img src="${def.icon}" />` : "<span>圖</span>";
          delete preview._slotData;
          preview.removeAttribute("data-slot-data");
          container.querySelector(`[data-btn-icon="${idx}"]`).value = "";
          container.querySelector(`[data-btn-name="${idx}"]`).value = def.name || "";
          const urlInput = container.querySelector(`[data-btn-url="${idx}"]`);
          const internalSelect = container.querySelector(`[data-btn-internal="${idx}"]`);
          const defUrl = def.url || "#";
          const isDefInternal = internalLinks.some((link) => link.value === defUrl);
          if (internalSelect) internalSelect.value = isDefInternal ? defUrl : "";
          if (urlInput) {
            urlInput.value = defUrl;
            urlInput.disabled = isDefInternal;
          }
          const externalCheck = container.querySelector(`[data-btn-external="${idx}"]`);
          if (externalCheck) externalCheck.checked = Boolean(def.openExternal);
        });
      });

      container.querySelectorAll("[data-btn-icon]").forEach(input => {
        input.addEventListener("input", () => {
          const idx = input.getAttribute("data-btn-icon");
          const url = input.value.trim();
          const preview = document.getElementById(`${containerId}_preview_${idx}`);
          const slotData = preview ? (preview._slotData || preview.getAttribute("data-slot-data") || "") : "";
          if (url) {
            preview.innerHTML = `<img src="${url}" />`;
          } else if (slotData) {
            preview.innerHTML = `<img src="${slotData}" />`;
          } else {
            const current = (() => {
              const name = container.querySelector(`[data-btn-name="${idx}"]`)?.value || "";
              const imgSrc = preview && preview.querySelector ? (preview.querySelector("img")?.getAttribute("src") || "") : "";
              return { name, icon: imgSrc };
            })();
            const def = resolveDefaultButton(current, parseInt(idx, 10));
            preview.innerHTML = def.icon ? `<img src="${def.icon}" />` : "<span>圖</span>";
          }
        });
      });

      const readButtonsFromSettingsDom = () => {
        const buttons = [];
        for (let i = 0; i < buttonCount; i++) {
          const name = container.querySelector(`[data-btn-name="${i}"]`)?.value || "";
          const internalSelect = container.querySelector(`[data-btn-internal="${i}"]`);
          const urlInput = container.querySelector(`[data-btn-url="${i}"]`);
          const url = internalSelect && internalSelect.value ? internalSelect.value : (urlInput ? (urlInput.value || "") : "");
          const openExternal = container.querySelector(`[data-btn-external="${i}"]`)?.checked || false;
          const iconUrl = container.querySelector(`[data-btn-icon="${i}"]`)?.value || "";
          const preview = document.getElementById(`${containerId}_preview_${i}`);
          const data = (preview && (preview._slotData || preview.getAttribute("data-slot-data"))) || "";
          const previewIcon = !data ? (preview && preview.querySelector ? (preview.querySelector("img")?.getAttribute("src") || "") : "") : "";
          buttons.push({
            name,
            url,
            openExternal,
            icon: iconUrl || (data ? "" : previewIcon),
            data: data,
          });
        }
        return buttons;
      };

      const bindReorder = () => {
        const slots = Array.from(container.querySelectorAll(".button-slot"));
        slots.forEach((slot) => {
          slot.addEventListener("dragstart", (e) => {
            const t = e && e.target && e.target.closest ? e.target.closest("input,select,button,textarea") : null;
            if (t) {
              e.preventDefault();
              return;
            }
            const idx = slot.getAttribute("data-slot-index");
            try {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", String(idx || ""));
            } catch {}
          });
          slot.addEventListener("dragover", (e) => {
            e.preventDefault();
            slot.classList.add("drag-over");
          });
          slot.addEventListener("dragleave", () => {
            slot.classList.remove("drag-over");
          });
          slot.addEventListener("drop", (e) => {
            e.preventDefault();
            slot.classList.remove("drag-over");
            let fromIdx = -1;
            try {
              fromIdx = parseInt(String(e.dataTransfer.getData("text/plain") || ""), 10);
            } catch {}
            const toIdx = parseInt(String(slot.getAttribute("data-slot-index") || ""), 10);
            if (!Number.isFinite(fromIdx) || !Number.isFinite(toIdx) || fromIdx < 0 || toIdx < 0) return;
            if (fromIdx === toIdx) return;
            const buttons = readButtonsFromSettingsDom();
            if (fromIdx >= buttons.length || toIdx >= buttons.length) return;
            const moved = buttons.splice(fromIdx, 1)[0];
            buttons.splice(toIdx, 0, moved);
            unitConfigCache = unitConfigCache && typeof unitConfigCache === "object" ? unitConfigCache : {};
            unitConfigCache[storeKey] = buttons;
            renderRowButtonSettings(containerId, storeKey, defaultButtons);
          });
        });
      };
      bindReorder();
    };

    const renderServiceSettings = (cfg) => {
      const input = document.getElementById("modal_service_url");
      if (input) {
        input.value = cfg && cfg.serviceUrl ? cfg.serviceUrl : "";
      }
    };

    const ADS_PAGES = [
      "member.html",
      "live-meeting.html",
      "parking.html",
      "visitor-resident.html",
      "bulletin-activity.html",
      "bulletin-clean.html",
      "bulletin-community.html",
      "bulletin-finance.html",
      "bulletin-meeting.html",
      "bulletin-repair.html",
      "facility.html",
      "parcel.html",
    ];
    let adsActivePage = ADS_PAGES[0];
    let adsDraftPages = {};

    const normalizeAdsPageKey = (v) => {
      const s = String(v || "").trim();
      return ADS_PAGES.includes(s) ? s : ADS_PAGES[0];
    };

    const clonePlain = (obj) => {
      const o = obj && typeof obj === "object" ? obj : {};
      try {
        if (typeof structuredClone === "function") return structuredClone(o);
      } catch {}
      try {
        return JSON.parse(JSON.stringify(o));
      } catch {
        return {};
      }
    };

    const ensureAdsDraftLoaded = (cfg) => {
      const fromCfg = cfg && cfg.adsFooter && typeof cfg.adsFooter === "object" ? cfg.adsFooter : {};
      const pages = fromCfg && typeof fromCfg.pages === "object" && fromCfg.pages ? fromCfg.pages : {};
      adsDraftPages = clonePlain(pages);
    };

    const readAdsImagesFromDom = () => {
      const images = [];
      for (let i = 0; i < 8; i += 1) {
        const url = document.querySelector(`[data-ads-slot-url="${i}"]`)?.value || "";
        const link = document.querySelector(`[data-ads-slot-link="${i}"]`)?.value || "";
        const data = document.getElementById(`ads_slot_preview_${i}`)?.getAttribute("data-slot-data") || "";
        images.push({ url: String(url || ""), link: String(link || ""), data: String(data || "") });
      }
      return images;
    };

    const persistAdsPageFromDom = () => {
      const pageKey = normalizeAdsPageKey(document.getElementById("modal_ads_page")?.value || adsActivePage);
      const interval = parseInt(document.getElementById("modal_ads_interval")?.value, 10);
      const intervalSec = Number.isFinite(interval) && interval > 0 ? interval : 3;
      adsDraftPages[pageKey] = {
        intervalSec,
        images: readAdsImagesFromDom()
      };
    };

    const renderAdsFooterSettings = (cfg) => {
      ensureAdsDraftLoaded(cfg);
      const pageSel = document.getElementById("modal_ads_page");
      const intervalInput = document.getElementById("modal_ads_interval");
      const list = document.getElementById("adsImageList");
      if (!pageSel || !intervalInput || !list) return;

      const safePage = normalizeAdsPageKey(pageSel.value || adsActivePage);
      adsActivePage = safePage;
      pageSel.value = safePage;

      const saved = adsDraftPages[safePage] && typeof adsDraftPages[safePage] === "object" ? adsDraftPages[safePage] : {};
      const images = Array.isArray(saved.images) ? saved.images : [];
      const intervalSec = parseInt(saved.intervalSec, 10);
      intervalInput.value = (Number.isFinite(intervalSec) && intervalSec > 0 ? intervalSec : 3);

      let html = "";
      for (let i = 0; i < 8; i += 1) {
        const v = images[i] || { url: "", link: "", data: "" };
        html += `
          <div class="image-slot" data-slot-index="${i}">
            <div class="slot-preview" id="ads_slot_preview_${i}" ${v.data ? `data-slot-data="${v.data}"` : ""}>
              ${v.data || v.url ? `<img src="${v.data || v.url}" />` : "<span>2:1</span>"}
            </div>
            <div class="slot-inputs">
              <div class="slot-actions">
                <input type="text" placeholder="輸入圖片網址" value="${v.url || ""}" data-ads-slot-url="${i}" />
                <input type="text" placeholder="點擊連結（新視窗）" value="${v.link || ""}" data-ads-slot-link="${i}" />
                <button class="btn btn-sm" type="button" data-ads-slot-upload="${i}">上傳</button>
                <input type="file" accept="image/*" hidden data-ads-slot-file="${i}" />
                <button class="btn btn-sm danger" type="button" data-ads-slot-clear="${i}">清除</button>
              </div>
            </div>
          </div>
        `;
      }
      list.innerHTML = html;

      if (!pageSel._boundAdsChange) {
        pageSel._boundAdsChange = true;
        pageSel.addEventListener("change", () => {
          persistAdsPageFromDom();
          adsActivePage = normalizeAdsPageKey(pageSel.value);
          renderAdsFooterSettings({ adsFooter: { pages: adsDraftPages } });
        });
      }

      if (!intervalInput._boundAdsChange) {
        intervalInput._boundAdsChange = true;
        intervalInput.addEventListener("change", () => persistAdsPageFromDom());
      }

      list.querySelectorAll("[data-ads-slot-upload]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-ads-slot-upload");
          list.querySelector(`[data-ads-slot-file="${idx}"]`)?.click();
        });
      });

      list.querySelectorAll("[data-ads-slot-file]").forEach((input) => {
        input.addEventListener("change", async () => {
          const idx = input.getAttribute("data-ads-slot-file");
          const file = input.files && input.files[0] ? input.files[0] : null;
          if (!file) return;
          try {
            const dataUrl = await fileToCompressedDataUrl(file);
            const preview = document.getElementById(`ads_slot_preview_${idx}`);
            if (preview) {
              preview.innerHTML = `<img src="${dataUrl}" />`;
              preview.setAttribute("data-slot-data", dataUrl);
            }
            persistAdsPageFromDom();
          } catch (err) {
            console.error(err);
          }
        });
      });

      list.querySelectorAll("[data-ads-slot-clear]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = btn.getAttribute("data-ads-slot-clear");
          const preview = document.getElementById(`ads_slot_preview_${idx}`);
          if (preview) {
            preview.innerHTML = "<span>2:1</span>";
            preview.removeAttribute("data-slot-data");
          }
          const urlInput = list.querySelector(`[data-ads-slot-url="${idx}"]`);
          if (urlInput) urlInput.value = "";
          const linkInput = list.querySelector(`[data-ads-slot-link="${idx}"]`);
          if (linkInput) linkInput.value = "";
          persistAdsPageFromDom();
        });
      });

      list.querySelectorAll("[data-ads-slot-url]").forEach((input) => {
        input.addEventListener("input", () => {
          const idx = input.getAttribute("data-ads-slot-url");
          const url = String(input.value || "").trim();
          const preview = document.getElementById(`ads_slot_preview_${idx}`);
          const slotData = preview ? preview.getAttribute("data-slot-data") : "";
          if (!preview) return;
          if (url) {
            preview.innerHTML = `<img src="${url}" />`;
          } else if (slotData) {
            preview.innerHTML = `<img src="${slotData}" />`;
          } else {
            preview.innerHTML = "<span>2:1</span>";
          }
          persistAdsPageFromDom();
        });
      });

      list.querySelectorAll("[data-ads-slot-link]").forEach((input) => {
        input.addEventListener("input", () => persistAdsPageFromDom());
      });
    };

    const closeUnitModal = () => {
      if (!unitModal) return;
      unitModal.hidden = true;
      detachUnitKeydown();
      detachUnitKeydown = () => {};
      unitCommunityId = "";
      unitConfigCache = null;
      adsActivePage = ADS_PAGES[0];
      adsDraftPages = {};
      setActiveUnitTab("units");
      clearUnitStatus();
      const totalUnitsCountEl = document.getElementById("totalUnitsCount");
      if (totalUnitsCountEl) totalUnitsCountEl.textContent = "總戶數：0";
    };

    const openUnitModal = (community) => {
      if (!unitModal || !tbody) return;
      unitCommunityId = String(community?.id || "");
      const list = Array.isArray(community?.units) ? community.units : [];
      
      if (tbody) {
        tbody.innerHTML = "";
        list.forEach(u => {
          const rowData = typeof u === "object" && u !== null ? u : { id: String(u) };
          tbody.appendChild(createUnitRow(rowData));
        });
        if (list.length === 0) tbody.appendChild(createUnitRow());
      }

      clearUnitStatus();
      unitModal.hidden = false;
      setActiveUnitTab("units");
      updateUnitHeaderCounts();
      const cid = String(unitCommunityId || "");
      if (cid) {
        loadUnitConfig(cid).then((cfg) => {
          unitConfigCache = cfg || {};
          renderUnitFeatureList(unitConfigCache);
          renderRowAImageSettings(unitConfigCache);
          renderRowButtonSettings("rowDButtonList", "rowDButtons", defaultRowDButtons);
          renderRowButtonSettings("rowFButtonList", "rowFButtons", defaultRowFButtons);
          renderRowButtonSettings("committeeButtonList", "committeeButtons", defaultCommitteeButtons);
          renderServiceSettings(unitConfigCache);
          renderAdsFooterSettings(unitConfigCache);
        }).catch(() => {
          unitConfigCache = {};
          renderUnitFeatureList(unitConfigCache);
          renderRowAImageSettings(unitConfigCache);
          renderRowButtonSettings("rowDButtonList", "rowDButtons", defaultRowDButtons);
          renderRowButtonSettings("rowFButtonList", "rowFButtons", defaultRowFButtons);
          renderRowButtonSettings("committeeButtonList", "committeeButtons", defaultCommitteeButtons);
          renderServiceSettings(unitConfigCache);
          renderAdsFooterSettings(unitConfigCache);
        });
      }
      const onKeydown = (e) => {
        if (e.key === "Escape") closeUnitModal();
      };
      document.addEventListener("keydown", onKeydown);
      detachUnitKeydown = () => document.removeEventListener("keydown", onKeydown);
    };

    if (btnAddRow) btnAddRow.addEventListener("click", () => {
      if (tbody) {
        const row = createUnitRow();
        tbody.appendChild(row);
        updateUnitHeaderCounts();
        row.querySelector("input").focus();
      }
    });

    if (btnExport) btnExport.addEventListener("click", () => {
      if (!window.XLSX) {
        alert("Excel 函式庫尚未載入，請稍後再試。");
        return;
      }
      const rows = Array.from(tbody.querySelectorAll("tr"));
      const data = rows.map(tr => ({
        "戶號": tr.querySelector(".u-id").value.trim(),
        "地址": tr.querySelector(".u-address").value.trim(),
        "棟別": tr.querySelector(".u-building").value.trim(),
        "坪數": tr.querySelector(".u-area").value.trim(),
        "區分所有權人%": tr.querySelector(".u-ownership").value.trim()
      })).filter(x => x["戶號"]);

      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "戶號列表");
      XLSX.writeFile(wb, `戶號列表_${unitCommunityId}.xlsx`);
    });

    if (btnImport) btnImport.addEventListener("click", () => inputImport.click());
    if (inputImport) inputImport.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!window.XLSX) {
        alert("Excel 函式庫尚未載入，請稍後再試。");
        return;
      }
      const reader = new FileReader();
      reader.onload = (re) => {
        try {
          const data = new Uint8Array(re.target.result);
          const workbook = XLSX.read(data, { type: "array" });
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          const json = XLSX.utils.sheet_to_json(firstSheet);
          
          if (json.length === 0) {
            showUnitError("檔案中沒有資料。");
            return;
          }

          if (tbody) {
            tbody.innerHTML = "";
            json.forEach(row => {
              const values = Object.values(row);
              const id = String(row["戶號"] || row["id"] || row["戶"] || Object.values(row)[0] || "").trim();
              const addr = String(row["地址"] || row["address"] || Object.values(row)[1] || "").trim();
              const building = String(row["棟別"] || row["building"] || (values.length >= 5 ? values[2] : "") || "").trim();
              const area = String(row["坪數"] || row["area"] || (values.length >= 5 ? values[3] : values[2]) || "").trim();
              const own = String(row["區分所有權人%"] || row["ownership"] || (values.length >= 5 ? values[4] : values[3]) || "").trim();
              if (id) tbody.appendChild(createUnitRow({ id, address: addr, building, area, ownership: own }));
            });
            updateUnitHeaderCounts();
          }
          showUnitError("匯入成功，請確認後點擊儲存。");
          unitStatus.classList.remove("error");
        } catch (err) {
          console.error("Import failed:", err);
          showUnitError("匯入失敗，請檢查檔案格式。");
        } finally {
          inputImport.value = "";
        }
      };
      reader.readAsArrayBuffer(file);
    });

    if (unitCancelBtn) unitCancelBtn.addEventListener("click", closeUnitModal);
    if (unitCloseBtn) unitCloseBtn.addEventListener("click", closeUnitModal);
    if (unitBackdrop) unitBackdrop.addEventListener("click", closeUnitModal);

    if (tbody && !tbody._boundInput) {
      tbody._boundInput = true;
      tbody.addEventListener("input", (e) => {
        if (e.target && (e.target.classList.contains("u-area") || e.target.classList.contains("u-ownership") || e.target.classList.contains("u-id"))) {
          updateUnitHeaderCounts();
        }
      });
    }

    if (unitModal && !unitModal._boundTabs) {
      unitModal._boundTabs = true;
      unitModal.addEventListener("click", (e) => {
        const t = e.target && e.target.closest ? e.target.closest("[data-unit-tab]") : null;
        if (!t) return;
        e.preventDefault();
        setActiveUnitTab(String(t.getAttribute("data-unit-tab") || "units"));
      });
    }
    if (unitFeatureList && !unitFeatureList._boundChange) {
      unitFeatureList._boundChange = true;
      unitFeatureList.addEventListener("change", () => updateUnitHeaderCounts());
    }
    if (unitFeatureList && !unitFeatureList._boundReorder) {
      unitFeatureList._boundReorder = true;
      unitDrag = {
        active: false,
        timer: null,
        pointerId: null,
        dragEl: null,
      };

      const clearTimer = () => {
        if (!unitDrag || !unitDrag.timer) return;
        clearTimeout(unitDrag.timer);
        unitDrag.timer = null;
      };

      const stopDrag = () => {
        if (!unitDrag || !unitDrag.active) return;
        unitDrag.active = false;
        if (unitDrag.dragEl) unitDrag.dragEl.classList.remove("dragging");
        unitFeatureList.classList.remove("reordering");
        unitDrag.dragEl = null;
        unitDrag.pointerId = null;
        if (unitConfigCache && typeof unitConfigCache === "object") {
          unitConfigCache.communityButtonsOrder = getFeatureOrderFromDom();
        }
      };

      unitFeatureList.addEventListener("pointerdown", (e) => {
        const row = e.target && e.target.closest ? e.target.closest('label.check[data-feature-row]') : null;
        if (!row) return;
        if (unitDrag.active) return;
        clearTimer();
        unitDrag.pointerId = e.pointerId;
        unitDrag.timer = setTimeout(() => {
          unitDrag.active = true;
          unitDrag.dragEl = row;
          unitFeatureList.classList.add("reordering");
          row.classList.add("dragging");
          try { row.setPointerCapture(e.pointerId); } catch {}
        }, 350);
      });

      unitFeatureList.addEventListener("pointermove", (e) => {
        if (!unitDrag || !unitDrag.active) return;
        e.preventDefault();
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const over = el && el.closest ? el.closest('label.check[data-feature-row]') : null;
        if (!over || over === unitDrag.dragEl) return;
        if (!unitFeatureList.contains(over)) return;
        const rect = over.getBoundingClientRect();
        const before = e.clientY < rect.top + rect.height / 2;
        if (before) {
          unitFeatureList.insertBefore(unitDrag.dragEl, over);
        } else {
          unitFeatureList.insertBefore(unitDrag.dragEl, over.nextSibling);
        }
      }, { passive: false });

      unitFeatureList.addEventListener("pointerup", () => {
        clearTimer();
        stopDrag();
      });
      unitFeatureList.addEventListener("pointercancel", () => {
        clearTimer();
        stopDrag();
      });
      unitFeatureList.addEventListener("click", () => {
        clearTimer();
      }, true);
    }
    if (unitFeatureAll && !unitFeatureAll._boundAll) {
      unitFeatureAll._boundAll = true;
      unitFeatureAll.addEventListener("change", () => {
        if (!unitFeatureList) return;
        const next = Boolean(unitFeatureAll.checked);
        unitFeatureList.querySelectorAll("input[data-feature-id]").forEach((x) => {
          x.checked = next;
        });
        updateUnitHeaderCounts();
        updateUnitSelectAllState();
      });
    }
    if (unitFeatureList && !unitFeatureList._boundSelectAllSync) {
      unitFeatureList._boundSelectAllSync = true;
      unitFeatureList.addEventListener("change", () => updateUnitSelectAllState());
    }

    if (unitForm) {
      unitForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = String(unitCommunityId || "");
        if (!id) {
          closeUnitModal();
          return;
        }

        const uniq = [];
        const seen = new Set();
        const rows = Array.from(tbody.querySelectorAll("tr"));
        
        for (const tr of rows) {
          const uId = tr.querySelector(".u-id").value.trim();
          const address = tr.querySelector(".u-address").value.trim();
          const building = tr.querySelector(".u-building").value.trim();
          const area = tr.querySelector(".u-area").value.trim();
          const ownership = tr.querySelector(".u-ownership").value.trim();
          
          if (!uId) continue;
          if (seen.has(uId)) continue;
          seen.add(uId);

          uniq.push({ id: uId, address, building, area, ownership });
        }

        if (uniq.length === 0) {
          showUnitError("請至少輸入 1 個戶號。");
          return;
        }
        setBusy(true);
        try {
          const featureButtons = (() => {
            const base = unitConfigCache && unitConfigCache.communityButtons ? unitConfigCache.communityButtons : {};
            const next = { ...base };
            if (!unitFeatureList) return next;
            const selected = new Set(
              Array.from(unitFeatureList.querySelectorAll("[data-feature-id]"))
                .filter((x) => x && x.checked)
                .map((x) => String(x.getAttribute("data-feature-id") || "").trim())
                .filter(Boolean)
            );
            adminModules.forEach((m) => {
              const prev = next[m.id] && typeof next[m.id] === "object" ? next[m.id] : {};
              next[m.id] = { ...prev, enabled: selected.has(m.id) };
            });
            return next;
          })();
          const featureOrder = getFeatureOrderFromDom();

          const rowAImages = [];
          for (let i = 0; i < 8; i++) {
            const url = document.querySelector(`[data-slot-url="${i}"]`)?.value || "";
            const preview = document.getElementById(`slot_preview_${i}`);
            const data = (preview && (preview._slotData || preview.getAttribute("data-slot-data"))) || "";
            if (url || data) {
              rowAImages.push({ url, data });
            } else {
              rowAImages.push({ url: "", data: "" });
            }
          }
          const rowAInterval = parseInt(document.getElementById("modal_rowa_interval")?.value) || 5;

          const getButtonsFromDom = (containerId, defaultButtons) => {
            const container = document.getElementById(containerId);
            if (!container) return null;
            const buttons = [];
            const buttonCount = Array.isArray(defaultButtons) ? defaultButtons.length : 0;
            for (let i = 0; i < buttonCount; i++) {
              const name = container.querySelector(`[data-btn-name="${i}"]`)?.value || "";
              // 優先從內部連結選擇框獲取，如果沒有再從 URL 輸入框獲取
              const internalSelect = container.querySelector(`[data-btn-internal="${i}"]`);
              const urlInput = container.querySelector(`[data-btn-url="${i}"]`);
              let url = "";
              if (internalSelect && internalSelect.value) {
                url = internalSelect.value;
              } else if (urlInput) {
                url = urlInput.value || "";
              }
              const openExternal = container.querySelector(`[data-btn-external="${i}"]`)?.checked || false;
              const iconUrl = container.querySelector(`[data-btn-icon="${i}"]`)?.value || "";
              const preview = document.getElementById(`${containerId}_preview_${i}`);
              const data = (preview && (preview._slotData || preview.getAttribute("data-slot-data"))) || "";
              const previewIcon = !data ? (preview && preview.querySelector ? (preview.querySelector("img")?.getAttribute("src") || "") : "") : "";
              buttons.push({
                name,
                url,
                openExternal,
                icon: iconUrl || (data ? "" : previewIcon),
                data: data
              });
            }
            return buttons;
          };

          const rowDButtons = getButtonsFromDom("rowDButtonList", defaultRowDButtons) || (unitConfigCache.rowDButtons || defaultRowDButtons.map(b => ({ ...b })));
          const rowFButtons = getButtonsFromDom("rowFButtonList", defaultRowFButtons) || (unitConfigCache.rowFButtons || defaultRowFButtons.map(b => ({ ...b })));
          const committeeButtons = getButtonsFromDom("committeeButtonList", defaultCommitteeButtons) || (unitConfigCache.committeeButtons || defaultCommitteeButtons.map(b => ({ ...b })));
          const serviceUrl = document.getElementById("modal_service_url")?.value || "";
          persistAdsPageFromDom();
          const adsFooter = { pages: adsDraftPages };

          const configPayload = {
            communityButtons: featureButtons,
            communityButtonsOrder: featureOrder,
            rowAImages,
            rowAInterval,
            rowDButtons,
            rowFButtons,
            committeeButtons,
            serviceUrl,
            adsFooter,
          };
          const CONFIG_PAYLOAD_SOFT_LIMIT = 960 * 1024;
          const approxBytes = new Blob([JSON.stringify(configPayload)]).size;
          if (approxBytes > CONFIG_PAYLOAD_SOFT_LIMIT) {
            const sizeErr = new Error("payload-too-large");
            sizeErr.code = "resource-exhausted";
            sizeErr.approxBytes = approxBytes;
            throw sizeErr;
          }

          await Promise.all([
            db.collection("communities").doc(id).set(
              { units: uniq, updatedAt: FieldValue.serverTimestamp() },
              { merge: true }
            ),
            configDocRef(id).set(
              Object.assign({}, configPayload, { updatedAt: FieldValue.serverTimestamp() }),
              { merge: true }
            ),
          ]);
          try {
            closeUnitModal();
          } catch (closeErr) {
            console.warn("closeUnitModal error:", closeErr);
          }
        } catch (err) {
          console.error("unitModal save error:", err);
          const code = String(err && err.code ? err.code : "");
          const msg = String(err && err.message ? err.message : "") + " " + (typeof err === "object" ? JSON.stringify(err) : "");
          if (code.includes("permission-denied")) {
            showUnitError("沒有權限執行此操作。");
          } else if (
            code.includes("resource-exhausted") ||
            code === "payload-too-large" ||
            msg.includes("payload-too-large") ||
            msg.includes("too large") ||
            msg.includes("MAX_DOCUMENT_SIZE_EXCEEDED") ||
            msg.includes("Document exceeds the maximum allowed size")
          ) {
            showUnitError("圖片過大，請更換較小的圖片再試。");
          } else {
            showUnitError("儲存失敗，請稍後再試。");
          }
        } finally {
          setBusy(false);
        }
      });
    }

    const clearAiStatus = () => {
      if (!aiStatus) return;
      aiStatus.hidden = true;
      aiStatus.textContent = "";
      aiStatus.classList.remove("error");
    };

    const showAiError = (msg) => {
      if (!aiStatus) return;
      aiStatus.hidden = false;
      aiStatus.textContent = String(msg || "");
      aiStatus.classList.add("error");
    };

    const setActiveAiConfigTab = (tabId) => {
      const validTabs = ["standby", "lang", "ads", "guest", "resident"];
      const next = validTabs.includes(tabId) ? tabId : "standby";
      aiActiveTab = next;
      if (!aiModal) return;
      aiModal.querySelectorAll("[data-ai-tab]").forEach((b) => {
        b.setAttribute("aria-selected", String(b.getAttribute("data-ai-tab") || "") === next ? "true" : "false");
      });
      aiModal.querySelectorAll("[data-ai-panel]").forEach((p) => {
        p.hidden = String(p.getAttribute("data-ai-panel") || "") !== next;
      });
      const titles = { standby: "待機畫面設定", lang: "語系設定", ads: "廣告設定", guest: "訪客九宮格設定", resident: "住戶九宮格設定" };
      if (aiTitleTextEl) aiTitleTextEl.textContent = titles[next] || "待機畫面設定";
    };

    const addAiAdsRow = (value) => {
      const list = document.getElementById("aiAdsList");
      if (!list) return;
      const row = document.createElement("div");
      row.className = "ai-ads-row";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "ai-ads-input";
      input.placeholder = "https://www.youtube.com/watch?v=...";
      input.value = value == null ? "" : String(value);
      const del = document.createElement("button");
      del.type = "button";
      del.className = "icon-btn danger ai-ads-del";
      del.setAttribute("aria-label", "刪除");
      del.title = "刪除";
      del.textContent = "×";
      row.appendChild(input);
      row.appendChild(del);
      list.appendChild(row);
    };

    const renderAiAdsList = (videos) => {
      const list = document.getElementById("aiAdsList");
      if (!list) return;
      list.innerHTML = "";
      const arr = Array.isArray(videos) && videos.length ? videos : [""];
      arr.forEach((v) => addAiAdsRow(v));
    };

    const isAiGridImageIcon = (v) => {
      const s = String(v || "").trim();
      if (!s) return false;
      if (/^(data:|https?:|blob:)/i.test(s)) return true;
      return /\.(png|jpe?g|gif|webp|svg|bmp)(\?.*)?$/i.test(s);
    };

    const aiGridPreviewHtml = (icon) => {
      const s = String(icon || "").trim();
      if (/^i:/.test(s)) {
        const svg = AI_GRID_SVG_ICONS[s.slice(2)];
        if (svg) return `<span class="ai-grid-svg">${svg}</span>`;
      }
      if (isAiGridImageIcon(s)) return `<img src="${escapeHtml(s)}" alt="" />`;
      return `<span style="font-size:28px;line-height:1">${escapeHtml(s || "圖")}</span>`;
    };

    const normalizeAiGridItem = (saved, def) => {
      const d = def && typeof def === "object" ? def : {};
      const s = saved && typeof saved === "object" ? saved : {};
      const title = s.title != null && String(s.title).trim() !== "" ? String(s.title) : (d.title || "");
      const icon = s.icon != null && String(s.icon).trim() !== "" ? String(s.icon) : (d.icon || "");
      return {
        title,
        icon,
        enabled: typeof s.enabled === "boolean" ? s.enabled : (d.enabled !== false),
        action: typeof s.action === "string" ? s.action : (d.action || ""),
      };
    };

    const mergeAiGrid = (savedArr, defaults) => {
      const saved = Array.isArray(savedArr) ? savedArr : [];
      const n = Math.max(saved.length, defaults.length);
      const out = [];
      for (let i = 0; i < n; i++) out.push(normalizeAiGridItem(saved[i], defaults[i]));
      return out;
    };

    const readAiGridFromDom = (containerId) => {
      const container = document.getElementById(containerId);
      if (!container) return [];
      return Array.from(container.querySelectorAll("[data-ai-grid-slot]")).map((slot) => {
        const idx = slot.getAttribute("data-ai-grid-slot");
        const title = (container.querySelector(`[data-ai-grid-title="${idx}"]`)?.value || "").trim();
        const enabled = !!container.querySelector(`[data-ai-grid-enabled="${idx}"]`)?.checked;
        const iconInput = (container.querySelector(`[data-ai-grid-icon="${idx}"]`)?.value || "").trim();
        const preview = document.getElementById(`${containerId}_preview_${idx}`);
        const slotData = (preview && preview._slotData) || "";
        const baseIcon = slot.getAttribute("data-base-icon") || "";
        return {
          title,
          icon: slotData || iconInput || baseIcon,
          enabled,
          action: slot.getAttribute("data-ai-grid-action") || "",
        };
      });
    };

    const renderAiGridSettings = (containerId, defaults, initialItems) => {
      const container = document.getElementById(containerId);
      if (!container) return;

      const paint = (items) => {
        let html = "";
        items.forEach((it, i) => {
          const isImg = isAiGridImageIcon(it.icon);
          html += `
            <div class="button-slot" data-ai-grid-slot="${i}" data-ai-grid-action="${escapeHtml(it.action || "")}" data-base-icon="${escapeHtml(it.icon || "")}" draggable="true">
              <div class="btn-slot-preview" id="${containerId}_preview_${i}">${aiGridPreviewHtml(it.icon)}</div>
              <div class="btn-slot-inputs">
                <div class="btn-slot-row">
                  <label>標題</label>
                  <input type="text" value="${escapeHtml(it.title || "")}" data-ai-grid-title="${i}" placeholder="按鈕標題" />
                </div>
                <div class="btn-slot-row">
                  <label>顯示</label>
                  <label class="switch-inline">
                    <input type="checkbox" data-ai-grid-enabled="${i}" ${it.enabled ? "checked" : ""} />
                    <span class="switch-track"></span>
                    <span class="switch-text">開啟顯示</span>
                  </label>
                </div>
                <div class="btn-slot-actions">
                  <input type="text" value="${escapeHtml(isImg ? (it.icon || "") : "")}" placeholder="圖片網址（可留空用表情符號）" data-ai-grid-icon="${i}" />
                  <button class="btn btn-sm" type="button" data-ai-grid-upload="${i}">上傳</button>
                  <input type="file" accept="image/*" hidden data-ai-grid-file="${i}" />
                  <button class="btn btn-sm danger" type="button" data-ai-grid-clear="${i}">清除</button>
                </div>
              </div>
            </div>`;
        });
        container.innerHTML = html;

        container.querySelectorAll("[data-ai-grid-upload]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const idx = btn.getAttribute("data-ai-grid-upload");
            const fileInput = container.querySelector(`[data-ai-grid-file="${idx}"]`);
            if (fileInput) fileInput.click();
          });
        });

        container.querySelectorAll("[data-ai-grid-file]").forEach((input) => {
          input.addEventListener("change", async () => {
            const idx = input.getAttribute("data-ai-grid-file");
            const file = input.files && input.files[0];
            if (!file) return;
            try {
              const dataUrl = await fileToCompressedDataUrl(file);
              const preview = document.getElementById(`${containerId}_preview_${idx}`);
              if (preview) {
                preview.innerHTML = `<img src="${dataUrl}" alt="" />`;
                preview._slotData = dataUrl;
              }
              const iconInput = container.querySelector(`[data-ai-grid-icon="${idx}"]`);
              if (iconInput) iconInput.value = "";
            } catch (err) {
              console.error(err);
            }
          });
        });

        container.querySelectorAll("[data-ai-grid-icon]").forEach((input) => {
          input.addEventListener("input", () => {
            const idx = input.getAttribute("data-ai-grid-icon");
            const preview = document.getElementById(`${containerId}_preview_${idx}`);
            const slot = container.querySelector(`[data-ai-grid-slot="${idx}"]`);
            if (!preview) return;
            preview._slotData = "";
            const v = input.value.trim();
            const base = slot ? (slot.getAttribute("data-base-icon") || "") : "";
            preview.innerHTML = aiGridPreviewHtml(v || base);
          });
        });

        container.querySelectorAll("[data-ai-grid-clear]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const idx = parseInt(btn.getAttribute("data-ai-grid-clear"), 10);
            const def = defaults[idx] || {};
            const preview = document.getElementById(`${containerId}_preview_${idx}`);
            const slot = container.querySelector(`[data-ai-grid-slot="${idx}"]`);
            if (preview) {
              preview.innerHTML = aiGridPreviewHtml(def.icon || "");
              preview._slotData = "";
            }
            if (slot) slot.setAttribute("data-base-icon", def.icon || "");
            const iconInput = container.querySelector(`[data-ai-grid-icon="${idx}"]`);
            if (iconInput) iconInput.value = isAiGridImageIcon(def.icon) ? (def.icon || "") : "";
            const titleInput = container.querySelector(`[data-ai-grid-title="${idx}"]`);
            if (titleInput) titleInput.value = def.title || "";
            const enabledInput = container.querySelector(`[data-ai-grid-enabled="${idx}"]`);
            if (enabledInput) enabledInput.checked = def.enabled !== false;
          });
        });

        Array.from(container.querySelectorAll("[data-ai-grid-slot]")).forEach((slot) => {
          slot.addEventListener("dragstart", (e) => {
            const t = e && e.target && e.target.closest ? e.target.closest("input,select,button,textarea,label") : null;
            if (t) { e.preventDefault(); return; }
            try {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", String(slot.getAttribute("data-ai-grid-slot") || ""));
            } catch {}
          });
          slot.addEventListener("dragover", (e) => { e.preventDefault(); slot.classList.add("drag-over"); });
          slot.addEventListener("dragleave", () => slot.classList.remove("drag-over"));
          slot.addEventListener("drop", (e) => {
            e.preventDefault();
            slot.classList.remove("drag-over");
            let from = -1;
            try { from = parseInt(String(e.dataTransfer.getData("text/plain") || ""), 10); } catch {}
            const to = parseInt(String(slot.getAttribute("data-ai-grid-slot") || ""), 10);
            if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to < 0 || from === to) return;
            const list = readAiGridFromDom(containerId);
            if (from >= list.length || to >= list.length) return;
            const moved = list.splice(from, 1)[0];
            list.splice(to, 0, moved);
            paint(list);
          });
        });
      };

      const items = Array.isArray(initialItems) && initialItems.length
        ? initialItems.map((it, i) => normalizeAiGridItem(it, defaults[i]))
        : defaults.map((d) => normalizeAiGridItem(d, d));
      paint(items);
    };

    const renderAiConfigFields = (cfg) => {
      const ai = cfg && cfg.aiPage && typeof cfg.aiPage === "object" ? cfg.aiPage : {};
      const sb = ai.standby && typeof ai.standby === "object" ? ai.standby : {};
      const i18nCfg = ai.i18n && typeof ai.i18n === "object" ? ai.i18n : {};
      const ads = ai.ads && typeof ai.ads === "object" ? ai.ads : {};
      const setVal = (elId, v) => {
        const el = document.getElementById(elId);
        if (el) el.value = v == null ? "" : String(v);
      };
      setVal("ai_standby_comm", sb.comm || "");
      setVal("ai_standby_sub", sb.sub || "");
      setVal("ai_standby_video", sb.video || "");
      setVal("ai_standby_veil", sb.veil == null ? "" : sb.veil);
      setVal("ai_standby_wake", sb.wake || "");
      setVal("ai_standby_music", sb.music || "");
      setVal("ai_standby_idle", ai.idleLogoutSec == null ? "" : ai.idleLogoutSec);
      const defSel = document.getElementById("ai_lang_default");
      if (defSel) defSel.value = String(i18nCfg.default || "zh");
      const enabled = Array.isArray(i18nCfg.enabled) && i18nCfg.enabled.length ? i18nCfg.enabled : ["zh", "en", "jp", "kr"];
      const adsEnabledEl = document.getElementById("ai_ads_enabled");
      if (adsEnabledEl) adsEnabledEl.checked = ads.enabled !== false;
      const adsRotateEl = document.getElementById("ai_ads_rotate");
      if (adsRotateEl) adsRotateEl.checked = ads.rotate !== false;
      renderAiAdsList(ads.videos);
      if (aiModal) {
        aiModal.querySelectorAll("[data-ai-lang]").forEach((input) => {
          input.checked = enabled.includes(String(input.getAttribute("data-ai-lang") || ""));
        });
      }
      const grid = ai.grid && typeof ai.grid === "object" ? ai.grid : {};
      renderAiGridSettings(
        "aiGridGuestList",
        defaultAiGridGuest,
        Array.isArray(grid.guest) ? mergeAiGrid(grid.guest, defaultAiGridGuest) : null
      );
      renderAiGridSettings(
        "aiGridResidentList",
        defaultAiGridResident,
        Array.isArray(grid.resident) ? mergeAiGrid(grid.resident, defaultAiGridResident) : null
      );
    };

    const closeAiConfigModal = () => {
      if (!aiModal) return;
      aiModal.hidden = true;
      detachAiKeydown();
      detachAiKeydown = () => {};
      aiCommunityId = "";
      setActiveAiConfigTab("standby");
      clearAiStatus();
    };

    const openAiConfigModal = (community) => {
      if (!aiModal) return;
      aiCommunityId = String(community?.id || "");
      if (aiCommEl) aiCommEl.textContent = String(community?.name || aiCommunityId || "—");
      aiModal.hidden = false;
      setActiveAiConfigTab("standby");
      clearAiStatus();
      renderAiConfigFields({});
      const cid = String(aiCommunityId || "");
      if (cid) {
        loadUnitConfig(cid).then((cfg) => {
          if (String(aiCommunityId || "") !== cid) return;
          renderAiConfigFields(cfg || {});
        }).catch(() => {});
      }
      const onKeydown = (e) => {
        if (e.key === "Escape") closeAiConfigModal();
      };
      document.addEventListener("keydown", onKeydown);
      detachAiKeydown = () => document.removeEventListener("keydown", onKeydown);
    };

    if (aiModal && !aiModal._boundTabs) {
      aiModal._boundTabs = true;
      aiModal.addEventListener("click", (e) => {
        const t = e.target && e.target.closest ? e.target.closest("[data-ai-tab]") : null;
        if (!t) return;
        e.preventDefault();
        setActiveAiConfigTab(String(t.getAttribute("data-ai-tab") || "standby"));
      });
    }
    if (aiCancelBtn) aiCancelBtn.addEventListener("click", closeAiConfigModal);
    if (aiCloseBtn) aiCloseBtn.addEventListener("click", closeAiConfigModal);
    if (aiBackdrop) aiBackdrop.addEventListener("click", closeAiConfigModal);

    const aiAdsListEl = document.getElementById("aiAdsList");
    const btnAiAdsAdd = document.getElementById("btnAiAdsAdd");
    if (btnAiAdsAdd) btnAiAdsAdd.addEventListener("click", () => addAiAdsRow(""));
    if (aiAdsListEl && !aiAdsListEl._boundDel) {
      aiAdsListEl._boundDel = true;
      aiAdsListEl.addEventListener("click", (e) => {
        const del = e.target && e.target.closest ? e.target.closest(".ai-ads-del") : null;
        if (!del) return;
        e.preventDefault();
        const row = del.closest(".ai-ads-row");
        if (row) row.remove();
      });
    }

    if (aiForm && !aiForm._boundSubmit) {
      aiForm._boundSubmit = true;
      aiForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = String(aiCommunityId || "");
        if (!id) {
          closeAiConfigModal();
          return;
        }
        const val = (elId) => {
          const el = document.getElementById(elId);
          return el ? String(el.value || "").trim() : "";
        };
        const veilRaw = val("ai_standby_veil");
        const veil = veilRaw === "" ? 50 : Math.max(0, Math.min(100, parseInt(veilRaw, 10) || 0));
        const enabledLangs = aiModal
          ? Array.from(aiModal.querySelectorAll("[data-ai-lang]"))
              .filter((x) => x && x.checked)
              .map((x) => String(x.getAttribute("data-ai-lang") || ""))
          : [];
        if (enabledLangs.length === 0) {
          showAiError("請至少勾選一種語系。");
          return;
        }
        const adsEnabledEl = document.getElementById("ai_ads_enabled");
        const adsRotateEl = document.getElementById("ai_ads_rotate");
        const adsVideos = aiAdsListEl
          ? Array.from(aiAdsListEl.querySelectorAll(".ai-ads-input"))
              .map((x) => String(x.value || "").trim())
              .filter(Boolean)
          : [];
        const idleRaw = val("ai_standby_idle");
        const idleLogoutSec = idleRaw === "" ? 30 : Math.max(0, parseInt(idleRaw, 10) || 0);
        const aiPage = {
          standby: {
            comm: val("ai_standby_comm"),
            sub: val("ai_standby_sub"),
            video: val("ai_standby_video"),
            veil,
            wake: val("ai_standby_wake"),
            music: val("ai_standby_music"),
          },
          idleLogoutSec,
          i18n: {
            default: val("ai_lang_default") || "zh",
            enabled: enabledLangs,
          },
          ads: {
            enabled: !!(adsEnabledEl && adsEnabledEl.checked),
            rotate: !!(adsRotateEl && adsRotateEl.checked),
            videos: adsVideos,
          },
          grid: {
            guest: readAiGridFromDom("aiGridGuestList"),
            resident: readAiGridFromDom("aiGridResidentList"),
          },
        };
        setBusy(true);
        try {
          await configDocRef(id).set(
            { aiPage, updatedAt: FieldValue.serverTimestamp() },
            { merge: true }
          );
          closeAiConfigModal();
        } catch (err) {
          console.error("aiConfigModal save error:", err);
          const code = String(err && err.code ? err.code : "");
          showAiError(code.includes("permission-denied") ? "沒有權限執行此操作。" : "儲存失敗，請稍後再試。");
        } finally {
          setBusy(false);
        }
      });
    }

    if (imageUploader && imageInput) {
      const openPicker = () => imageInput.click();
      imageUploader.addEventListener("click", openPicker);
      imageUploader.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openPicker();
        }
      });
      imageInput.addEventListener("change", () => {
        const file = imageInput.files && imageInput.files[0];
        if (!file) return;
        modalImageFile = file;
        const reader = new FileReader();
        reader.onload = () => setImagePreview(String(reader.result || ""));
        reader.readAsDataURL(file);
      });
    }

    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = normalizeText(inputName ? inputName.value : "");
        const code = normalizeText(inputCode ? inputCode.value : "");
        const level = normalizeText(inputLevel ? inputLevel.value : "銅") || "銅";
        const area = normalizeText(inputArea ? inputArea.value : "台北") || "台北";
        const address = normalizeText(inputAddress ? inputAddress.value : "");
        const coord = readCoordInputs();
        if (!name || !code) {
          showModalError("請填寫社區名稱與社區代號。");
          return;
        }
        const list = state.communities || [];
        const duplicated = list.some((c) => String(c?.username || "") === code && String(c?.id || "") !== String(editCommunityId || ""));
        if (duplicated) {
          showModalError("社區代號已存在，請更換。");
          return;
        }
        showModalInfo("儲存中...");
        setBusy(true);
        try {
          const isEdit = Boolean(editCommunityId);
          const id = isEdit ? String(editCommunityId) : db.collection("communities").doc().id;
          const existing = isEdit ? (state.communities || []).find((c) => String(c?.id || "") === id) : null;
          let imageDataUrl = existing ? String(existing.imageDataUrl || "") : "";
          if (modalImageFile) imageDataUrl = await fileToCompressedDataUrl(modalImageFile);

          const payload = {
            id,
            name,
            username: code,
            level,
            area,
            address,
            latitude: coord.hasCoord ? coord.lat : null,
            longitude: coord.hasCoord ? coord.lng : null,
            checkinRange: coord.range,
            imageDataUrl,
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (!isEdit) payload.createdAt = FieldValue.serverTimestamp();
          if (!isEdit) payload.enabled = true;

          await db.collection("communities").doc(id).set(payload, { merge: true });
          if (!isEdit) await saveConfig(defaultConfig(), id);
          setActiveCommunityId(id);
          closeModal();
          await reloadCommunities();
          refresh();
        } catch (err) {
          const code = String(err && err.code ? err.code : "");
          if (code.includes("permission-denied")) {
            showModalError("沒有權限執行此操作。");
          } else if (code.includes("resource-exhausted")) {
            showModalError("圖片過大，請換小一點的圖片再試。");
          } else {
            showModalError("儲存失敗，請稍後再試。");
          }
        } finally {
          setBusy(false);
        }
      });
    }

    refresh();
  }

  function renderAreaFilterBar() {
    const bar = document.getElementById("areaFilter");
    if (!bar) return;
    const shouldShow = state.currentPage === "community" || state.currentPage === "board" || state.currentPage === "table" || state.currentPage === "shop" || state.currentPage === "accounts" || state.currentPage === "features";
    bar.hidden = !shouldShow;
    if (!shouldShow) return;

    const titleArea = document.getElementById("communityAreaName");
    if (titleArea) {
      const rv = normalizeAccountRoleView(state.accountsRoleView) || "resident";
      if (state.currentPage === "accounts") titleArea.textContent = getAccountRoleLabel(rv);
      else if (state.currentPage === "community") titleArea.textContent = "社區後台";
      else if (state.currentPage === "board") titleArea.textContent = "看板設定";
      else if (state.currentPage === "table") titleArea.textContent = "桌板設定";
      else if (state.currentPage === "shop") titleArea.textContent = "商店設定";
    }

    if (state.currentPage === "accounts") {
      const rv = normalizeAccountRoleView(state.accountsRoleView) || "resident";
      bar.innerHTML = `
        <div class="filter-left">
          <button type="button" class="filter-btn ${rv === "resident" ? "active" : ""}" data-accounts-role="resident" aria-pressed="${rv === "resident" ? "true" : "false"}">住戶</button>
        </div>
        <div class="filter-right">
          <button type="button" class="filter-btn ${rv === "board" ? "active" : ""}" data-accounts-role="board" aria-pressed="${rv === "board" ? "true" : "false"}">看板</button>
          <button type="button" class="filter-btn ${rv === "table" ? "active" : ""}" data-accounts-role="table" aria-pressed="${rv === "table" ? "true" : "false"}">桌板</button>
          <button type="button" class="filter-btn ${rv === "shop" ? "active" : ""}" data-accounts-role="shop" aria-pressed="${rv === "shop" ? "true" : "false"}">商店</button>
          <button type="button" class="filter-btn ${rv === "community" ? "active" : ""}" data-accounts-role="community" aria-pressed="${rv === "community" ? "true" : "false"}">社區</button>
          <button type="button" class="filter-btn ${rv === "worker" ? "active" : ""}" data-accounts-role="worker" aria-pressed="${rv === "worker" ? "true" : "false"}">工作</button>
          <button type="button" class="filter-btn ${rv === "company" ? "active" : ""}" data-accounts-role="company" aria-pressed="${rv === "company" ? "true" : "false"}">幹部</button>
          <button type="button" class="filter-btn ${rv === "admin" ? "active" : ""}" data-accounts-role="admin" aria-pressed="${rv === "admin" ? "true" : "false"}">系統</button>
        </div>
      `.trim();
    } else if (state.currentPage === "community") {
      bar.innerHTML = `<button type="button" class="filter-btn active" data-area="社區後台" aria-pressed="true">社區後台</button>`;
    } else if (state.currentPage === "board") {
      bar.innerHTML = `<button type="button" class="filter-btn active" data-area="看板設定" aria-pressed="true">看板設定</button>`;
    } else if (state.currentPage === "table") {
      bar.innerHTML = `<button type="button" class="filter-btn active" data-area="桌板設定" aria-pressed="true">桌板設定</button>`;
    } else if (state.currentPage === "shop") {
      bar.innerHTML = `<button type="button" class="filter-btn active" data-area="商店設定" aria-pressed="true">商店設定</button>`;
    } else if (state.currentPage === "features") {
      bar.innerHTML = FEATURES_TAB_ORDER.map((id) => {
        const t = FEATURES_TABS[id];
        const on = featuresActiveTab === id;
        return `<button type="button" class="filter-btn ${on ? "active" : ""}" data-features-tab="${id}" aria-pressed="${on ? "true" : "false"}">${t.label}</button>`;
      }).join("");
    }

    // 移除旧的事件绑定，重新绑定
    const oldBar = bar.cloneNode(true);
    bar.parentNode.replaceChild(oldBar, bar);
    
    oldBar.addEventListener("click", (e) => {
      const roleBtn = e.target && e.target.closest ? e.target.closest("[data-accounts-role]") : null;
      if (roleBtn && state.currentPage === "accounts") {
        const v = String(roleBtn.getAttribute("data-accounts-role") || "resident");
        if (v === state.accountsRoleView) return;
        state.accountsRoleView = v;
        state.categoryFilter = "__all__";
        state.search = "";
        openPage("accounts");
        return;
      }
      const ftBtn = e.target && e.target.closest ? e.target.closest("[data-features-tab]") : null;
      if (ftBtn && state.currentPage === "features") {
        setActiveFeaturesTab(ftBtn.getAttribute("data-features-tab"));
      }
    });
  }

  function mapCommunityDoc(d) {
    const v = d.data() || {};
    const units = Array.isArray(v.units) ? v.units : [];
    return {
      id: String(v.id || d.id),
      name: String(v.name || ""),
      username: String(v.username || ""),
      enabled: v.enabled !== false,
      level: String(v.level || "銅"),
      area: String(v.area || "台北"),
      imageDataUrl: String(v.imageDataUrl || ""),
      units,
      address: String(v.address || ""),
      latitude: v.latitude != null ? Number(v.latitude) : null,
      longitude: v.longitude != null ? Number(v.longitude) : null,
      checkinRange: v.checkinRange != null ? Number(v.checkinRange) : 50,
    };
  }

  function sortCommunities(list) {
    const areaOrder = { "台北": 1, "新北": 2, "桃園": 3 };
    return list.sort((a, b) => {
      const oA = areaOrder[a.area] || 99;
      const oB = areaOrder[b.area] || 99;
      if (oA !== oB) return oA - oB;
      const cA = String(a.username || "");
      const cB = String(b.username || "");
      return cA.localeCompare(cB, "zh-TW", { numeric: true });
    });
  }

  function reloadCommunities() {
    return db.collection("communities").get().then((snap) => {
      state.communities = sortCommunities(snap.docs.map(mapCommunityDoc));
    }).catch(() => {});
  }

  function ensureCommunitiesSubscription() {
    db.collection("communities").get().then(async (snap) => {
      state.communities = sortCommunities(snap.docs.map(mapCommunityDoc));
      console.log("[Debug] state.communities loaded:", state.communities.length);
      state.communities.forEach(c => console.log(`[Debug] Community: ${c.name}, Area: ${c.area}, ID: ${c.id}`));
      openPage(state.currentPage);
      const params = (() => {
        try {
          return new URLSearchParams(String(location.search || ""));
        } catch {
          return null;
        }
      })();
      const force = params ? String(params.get("migrateRowD") || "") === "1" : false;
      migrateAllCommunitiesRowDButtons({ force }).catch(() => {});
    }).catch(() => {
      state.communities = [];
      openPage(state.currentPage);
    });
  }

  function ensureConfigSubscription(communityId) {
    const cid = String(communityId || "default");
    state.unsubConfig = null;
    configDocRef(cid).get().then((doc) => {
      state.configByCommunityId.set(cid, doc && doc.exists ? (doc.data() || {}) : {});
      if (state.currentPage === "links") {
        const subEl = document.getElementById("pageSubtitle");
        const accounts = loadAccounts();
        const activeId = loadActiveCommunityId(accounts);
        const activeName = accounts.communities.find((c) => c.id === activeId)?.name || activeId;
        if (subEl) subEl.textContent = `設定「社區後台」與「住戶前台」按鈕功能與連結（社區：${activeName}）`;
        renderLinks();
      } else if (state.currentPage === "features") {
        refreshFeaturesIfActive();
      }
    }).catch(() => {
      state.configByCommunityId.set(cid, {});
      if (state.currentPage === "links") {
        renderLinks();
      }
    });
  }

  function openPage(page) {
    const nextPage = PAGES.includes(String(page || "")) ? String(page || "") : "accounts";
    state.currentPage = nextPage;
    try {
      localStorage.setItem(STORAGE_LAST_PAGE, nextPage);
    } catch {}
    try {
      const nextHash = `#${nextPage}`;
      if (location.hash !== nextHash) history.replaceState(null, "", nextHash);
    } catch {}
    const titleEl = document.getElementById("pageTitle");
    const subEl = document.getElementById("pageSubtitle");
    setNavCurrent(nextPage);
    if (subEl) {
      subEl.hidden = true;
      subEl.style.display = "none";
    }

    if (nextPage === "community" || nextPage === "board" || nextPage === "table" || nextPage === "shop") {
      titleEl.textContent = "社區列表";
      subEl.textContent = "";
      renderCommunity();
      renderAreaFilterBar();
      return;
    }
    if (nextPage === "features") {
      titleEl.textContent = "功能";
      subEl.textContent = "";
      ensureConfigSubscription(FEATURES_GLOBAL_CID);
      renderFeatures();
      renderAreaFilterBar();
      return;
    }
    if (nextPage === "accounts") {
      titleEl.textContent = "帳號開通";
      subEl.textContent = "管理社區與住戶的登入帳號開通狀態（示意）";
      renderAccounts();
      renderAreaFilterBar();
      return;
    }
    titleEl.textContent = "連結設定";
    const accounts = loadAccounts();
    const activeId = loadActiveCommunityId(accounts);
    const activeName = accounts.communities.find((c) => c.id === activeId)?.name || activeId;
    subEl.textContent = `設定「社區後台」與「住戶前台」按鈕功能與連結（社區：${activeName}）`;
    ensureConfigSubscription(activeId);
    renderLinks();
    renderAreaFilterBar();
  }

  const btnReset = document.getElementById("btnReset");
  if (btnReset) {
    btnReset.addEventListener("click", () => {
      localStorage.removeItem(STORAGE_ACTIVE_COMMUNITY);
      localStorage.removeItem(STORAGE_ACCOUNTS);
      localStorage.removeItem(STORAGE_CONFIG);
      location.reload();
    });
  }

  const bindSignOut = () => {
    const btn = document.getElementById("btnSignOut");
    if (!btn || btn._boundSignOut) return;
    btn._boundSignOut = true;
    btn.addEventListener("click", async () => {
      setBusy(true);
      try {
        sessionStorage.removeItem("csp_role");
        sessionStorage.removeItem("csp_sysadmin");
        await auth.signOut();
        location.href = "index.html";
      } catch {
        location.href = "index.html";
      }
    });
  };
  bindSignOut();
  document.addEventListener("DOMContentLoaded", bindSignOut);

  document.querySelectorAll("#nav button").forEach((b) => b.addEventListener("click", () => openPage(b.dataset.page)));
  window.addEventListener("hashchange", () => {
    const raw = String(location.hash || "").replace(/^#/, "");
    const seg = raw ? raw.split(/[/?]/)[0] : "";
    if (!PAGES.includes(seg)) return;
    if (seg === state.currentPage) return;
    openPage(seg);
  });

  auth.onAuthStateChanged((user) => {
    const role = sessionStorage.getItem("csp_role");
    if (!user) {
      location.href = "index.html";
      return;
    }
    if (role !== "admin") {
      location.href = "index.html";
      return;
    }
    const loginInfo = document.getElementById("loginInfo");
    if (loginInfo) loginInfo.textContent = `已登入：${user.email || "（未知）"}`;
    const fallback = document.getElementById("userAvatarFallback");
    if (fallback) fallback.textContent = String(user.email || "U").trim().slice(0, 1).toUpperCase() || "U";

    ensureCommunitiesSubscription();
    openPage(state.currentPage);
  });

})();
