(function () {
  "use strict";

  var STORAGE_KEY = "parking_view_records_v1";
  var MAX_HISTORY = 50;
  // 車牌字串處理、台灣車牌規則、OCR 校正字典與評分邏輯已抽至 js/lpr-core.js（共用模組）
  var normalizePlate = LPRCore.normalizePlate;
  var stripDash = LPRCore.stripDash;
  var formatPlate = LPRCore.formatPlate;
  var matchTWFormat = LPRCore.matchTWFormat;

  // ------- 共用狀態 / DOM ----------------------------------------------------
  var state = {
    stream: null,
    facing: "environment",
    cameraOn: false,
    autoRec: false,
    autoTimer: null,
    ocrBusy: false,
    ocrWarm: false,
    currentType: "car",
    lastResult: null,
    records: [],
    currentCommunityId: "default",
    currentUserId: "",
  };
  var els = {};
  function $(id) { return document.getElementById(id); }

  function elInit() {
    var map = [
      ["video","cameraVideo"],["canvas","cameraCanvas"],["capturedImg","capturedImg"],
      ["wrap","cameraWrap"],["placeholder","cameraPlaceholder"],["hint","cameraHint"],
      ["scan","scanOverlay"],["btnToggle","btnToggleCam"],["btnToggleLabel","btnToggleCamLabel"],
      ["btnFacing","btnSwitchFacing"],["btnCapture","btnCapture"],
      ["btnAuto","btnAutoRec"],["btnAutoLabel","btnAutoRecLabel"],
      ["typeCar","typeCar"],["typeMoto","typeMoto"],
      ["resultCard","resultCard"],["resultBadge","resultBadge"],["subLabel","plateSubLabel"],
      ["plateDisplay","plateDisplay"],["plateInput","plateInput"],["btnSave","btnSaveRecord"],
      ["confFill","confidenceFill"],["confText","confidenceText"],
      ["resultTypeSwitch","resultTypeSwitch"],
      ["progress","ocrProgress"],
      ["manualType","manualType"],["manualPlate","manualPlate"],["btnManual","btnManualSave"],
      ["cameraPanel","cameraPanel"],["historyPanel","historyPanel"],["tabs","pvTabs"],
      ["historyList","historyList"],["btnClearHistory","btnClearHistory"],
      ["layout","pvLayout"]
    ];
    for (var i = 0; i < map.length; i++) els[map[i][0]] = $(map[i][1]);
  }

  function escapeHtml(v) {
    var s = String(v == null ? "" : v);
    return s.replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c;
    });
  }

  function formatDateTime(v) {
    var d = v instanceof Date ? v : new Date(v);
    if (!Number.isFinite(d.getTime())) return "";
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  // ------- 攝影機 / 頁面基礎 -----------------------------------------------
  function ensureEmbedLayout() {
    try {
      var params = new URLSearchParams(location.search || "");
      var embed = String(params.get("embed") || "").trim() === "1";
      if (!embed || !els.layout) return;
      els.layout.style.gridTemplateRows = "minmax(56px, 8vh) minmax(56px, 8vh) minmax(0, 1fr) max-content";
    } catch {}
  }

  function setProgress(msg, active) {
    if (!els.progress) return;
    var t = String(msg || "").trim();
    els.progress.textContent = t;
    els.progress.classList.toggle("active", !!(active && t.length > 0));
  }

  function flashErrorInCard(message) {
    if (!els.resultCard || !message) return;
    renderResultRaw({ error: message });
  }

  async function openCamera() {
    if (!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function")) {
      setProgress("此裝置或瀏覽器不支援攝影機，請改用手動登錄。", true);
      flashErrorInCard("此瀏覽器不支援攝影機 API，請使用手動登錄列輸入車牌。");
      return false;
    }
    closeCamera(false);
    setProgress("正在開啟攝影機（若出現權限提示請選擇「允許」）...", true);
    try {
      var constraints = {
        audio: false,
        video: {
          facingMode: { ideal: state.facing },
          width: { ideal: state.facing === "environment" ? 1920 : 1280 },
          height: { ideal: state.facing === "environment" ? 1080 : 720 },
        },
      };
      var stream = await navigator.mediaDevices.getUserMedia(constraints);
      state.stream = stream;
      state.cameraOn = true;
      if (els.video) {
        els.video.srcObject = stream;
        try { await els.video.play(); } catch (_e) {}
      }
      if (els.placeholder) els.placeholder.classList.add("hidden");
      if (els.btnToggleLabel) els.btnToggleLabel.textContent = "關閉攝影機";
      if (els.btnCapture) els.btnCapture.disabled = false;
      if (els.scan) els.scan.classList.remove("hidden");
      if (els.capturedImg) els.capturedImg.classList.add("hidden");
      setProgress("攝影機已開啟。請將車牌置於框內，點擊「擷取辨識」或開啟自動辨識。", false);
      return true;
    } catch (err) {
      var name = err && err.name ? err.name : "";
      var msg;
      if (name === "NotAllowedError" || name === "SecurityError")
        msg = "已拒絕攝影機權限，請至瀏覽器設定 → 網站設定 → 開啟相機權限後重新整理。";
      else if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError")
        msg = "無法開啟指定鏡頭；若使用筆電請確認未被其他應用程式佔用。";
      else if (name === "NotReadableError")
        msg = "攝影機硬體被其他程式占用，請關閉視訊會議/條碼掃描 App 後重試。";
      else
        msg = "開啟攝影機失敗：" + (err && err.message ? err.message : "未知錯誤");
      setProgress(msg, true);
      flashErrorInCard(msg);
      state.cameraOn = false;
      return false;
    }
  }

  function closeCamera(clearHint) {
    stopAutoRec();
    if (state.stream) {
      try { state.stream.getTracks().forEach(function (t) { try { t.stop(); } catch {} }); } catch {}
      state.stream = null;
    }
    if (els.video) {
      try { els.video.pause(); } catch {}
      els.video.srcObject = null;
    }
    state.cameraOn = false;
    if (els.btnToggleLabel) els.btnToggleLabel.textContent = "開啟攝影機";
    if (els.btnCapture) els.btnCapture.disabled = true;
    if (els.scan) els.scan.classList.add("hidden");
    if (els.capturedImg) els.capturedImg.classList.add("hidden");
    if (clearHint !== false && els.placeholder) els.placeholder.classList.remove("hidden");
  }

  async function switchFacing() {
    state.facing = (state.facing === "environment" ? "user" : "environment");
    if (state.cameraOn) {
      var prev = state.facing === "environment" ? "user" : "environment";
      var ok = await openCamera();
      if (!ok) state.facing = prev;
    }
  }

  function captureFrame() {
    if (!els.canvas || !els.video) return null;
    var v = els.video;
    var w = v.videoWidth || 0; var h = v.videoHeight || 0;
    if (!w || !h) return null;
    // v309 準確率 2：先暫停視訊 → 1 幀再截圖 → 恢復播放，消除行動裝置快門動態模糊
    try { v.pause(); } catch (_eP) {}
    try {
      var c = els.canvas;
      c.width = w; c.height = h;
      var ctx = c.getContext("2d");
      if (!ctx) return null;
      try { ctx.drawImage(v, 0, 0, w, h); } catch (_e) { return null; }
      // v309 準確率 1：裁切更聚焦 2:1 車牌比例（上下 0.30/0.70、左右 0.17/0.83）
      // 車牌字元從 15-25px 提升到 Tesseract 最佳 30-50px，直接提升辨識基礎
      var cropTop = Math.round(h * 0.30), cropBottom = Math.round(h * 0.70);
      var cropLeft = Math.round(w * 0.17), cropRight = Math.round(w * 0.83);
      var croppedW = Math.max(10, cropRight - cropLeft);
      var croppedH = Math.max(10, cropBottom - cropTop);
      var tmp = document.createElement("canvas");
      tmp.width = w; tmp.height = h;
      var tctx = tmp.getContext("2d");
      if (!tctx) return null;
      tctx.drawImage(v, 0, 0, w, h);
      c.width = croppedW; c.height = croppedH;
      var ctx2 = c.getContext("2d");
      if (!ctx2) return null;
      ctx2.drawImage(tmp, cropLeft, cropTop, croppedW, croppedH, 0, 0, croppedW, croppedH);
      try { return c.toDataURL("image/jpeg", 0.95); } catch (_e2) { return null; }
    } finally {
      try { v.play(); } catch (_ePl) {}
    }
  }

  function captureFrameWithRetry(maxAttempts) {
    var n = Math.max(1, maxAttempts || 3);
    for (var i = 0; i < n; i++) {
      var out = captureFrame();
      if (out) return out;
    }
    return null;
  }

  function showCaptured(dataUrl) {
    if (!els.capturedImg || !dataUrl) return;
    els.capturedImg.src = dataUrl;
    els.capturedImg.classList.remove("hidden");
  }

  async function warmupTesseract() {
    if (typeof Tesseract === "undefined") return false;
    if (state.ocrWarm) return true;
    var ok = await LPRCore.warmup(setProgress);
    if (ok) {
      state.ocrWarm = true;
      if (!state.cameraOn) setProgress("OCR 模組就緒。點擊「開啟攝影機」後開始掃描。", false);
      else setProgress("OCR 模組就緒。請將車牌置於框內並點擊「擷取辨識」。", false);
    }
    return ok;
  }

  // ------- 多路徑 OCR 主流程（委派共用引擎 LPRCore）--------------------------
  async function runOCRAggregate(originalDataUrl) {
    if (state.ocrBusy) return null;
    state.ocrBusy = true;
    try {
      var best = await LPRCore.recognizePlate(originalDataUrl, {
        type: state.currentType,
        onProgress: setProgress,
        onError: flashErrorInCard,
      });
      if (best) state.ocrWarm = true;
      return best;
    } finally {
      state.ocrBusy = false;
    }
  }

  function renderResultRaw(opts) {
    if (!els.resultCard) return;
    els.resultCard.classList.remove("hidden");
    if (els.subLabel) els.subLabel.textContent = "";
    if (opts && opts.error) {
      if (els.plateDisplay) {
        els.plateDisplay.style.color = "#b91c1c";
        els.plateDisplay.style.fontSize = "16px";
        els.plateDisplay.style.letterSpacing = "0";
        els.plateDisplay.textContent = opts.error;
      }
      if (els.resultBadge) els.resultBadge.textContent = "錯誤";
      if (els.plateInput) els.plateInput.value = "";
      if (els.confFill) els.confFill.style.width = "0%";
      if (els.confText) els.confText.textContent = "— %";
    } else {
      if (els.plateDisplay) {
        els.plateDisplay.style.color = "";
        els.plateDisplay.style.fontSize = "";
        els.plateDisplay.style.letterSpacing = "";
      }
    }
    scrollResultIntoView();
  }

  function renderResult(best) {
    var plate = best ? best.plate : "";
    var confidence = best ? (best.confidence || 0) : 0;
    var vehicleType = (best && best.rule) ? best.rule.type : state.currentType;
    var subLabel = (best && best.rule) ? best.rule.label : "未知格式";
    state.lastResult = { plate: plate, confidence: confidence, type: vehicleType, rule: best && best.rule };
    if (els.resultCard) els.resultCard.classList.remove("hidden");
    if (els.resultBadge) {
      els.resultBadge.textContent = vehicleType === "moto" ? "機車" : "汽車";
      els.resultBadge.className = "plate-badge " + (vehicleType === "moto" ? "moto" : "car");
    }
    if (els.subLabel) {
      els.subLabel.textContent = subLabel + (best && best.pipeline ? " ‧ " + best.pipeline : "");
      els.subLabel.style.display = "block";
      els.subLabel.style.marginBottom = "8px";
      els.subLabel.style.fontSize = "12px";
      els.subLabel.style.color = "#6b7280";
      els.subLabel.style.fontWeight = "700";
      els.subLabel.style.textAlign = "center";
    }
    if (els.plateDisplay) {
      els.plateDisplay.style.color = "";
      els.plateDisplay.style.fontSize = "";
      els.plateDisplay.style.letterSpacing = "";
    }
    var display = plate ? formatPlate(plate) : "（未偵測到，請手動輸入）";
    if (els.plateDisplay) els.plateDisplay.textContent = display;
    if (els.plateInput) els.plateInput.value = stripDash(plate);
    var pct = Math.max(0, Math.min(100, Number(confidence) || 0));
    if (els.confFill) els.confFill.style.width = pct + "%";
    if (els.confText) els.confText.textContent = pct + " %";
    if (els.resultTypeSwitch) {
      els.resultTypeSwitch.querySelectorAll("button").forEach(function (b) {
        b.classList.toggle("active", String(b.dataset.rtype || "") === vehicleType);
      });
    }
    switchResultType(vehicleType);
    scrollResultIntoView();
  }

  function scrollResultIntoView() {
    if (!els.resultCard) return;
    try {
      if (typeof els.resultCard.scrollIntoView === "function") {
        els.resultCard.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } catch (_e) {}
  }

  function switchResultType(type) {
    var t = String(type || "car");
    state.currentType = t;
    if (state.lastResult) state.lastResult.type = t;
    if (els.resultBadge && (!state.lastResult || !state.lastResult.rule)) {
      els.resultBadge.textContent = t === "moto" ? "機車" : "汽車";
      els.resultBadge.className = "plate-badge " + (t === "moto" ? "moto" : "car");
    }
    if (els.typeCar) els.typeCar.classList.toggle("active", t === "car");
    if (els.typeMoto) els.typeMoto.classList.toggle("active", t === "moto");
  }

  async function doCaptureAndRecognize() {
    if (!state.cameraOn) {
      setProgress("請先點擊「開啟攝影機」後再進行辨識。", true);
      return;
    }
    var dataUrl = captureFrameWithRetry(3);
    if (!dataUrl) {
      var msg = "尚未取得影像串流（畫面尚未就緒）。請等待 1~2 秒讓攝影機啟動完成後再嘗試。";
      setProgress(msg, true);
      flashErrorInCard(msg);
      return;
    }
    showCaptured(dataUrl);
    var best = await runOCRAggregate(dataUrl);
    if (!best || !best.plate) {
      var noPlateMsg = "未偵測到符合台灣車牌格式的字串。建議：①靠近車牌 20~40 公分 ②光線充足無反光 ③角度正面；仍失敗可手動輸入下方。";
      setProgress(noPlateMsg, true);
      flashErrorInCard(noPlateMsg);
      state.lastResult = null;
      return;
    }
    renderResult(best);
    var score = best.score || 0;
    var suggest = score >= 95 ? "信心度高，可直接儲存。"
      : (score >= 70 ? "建議核對字元是否正確，再按下「儲存」。"
                   : "字元可能有誤，請手動修正後再儲存。");
    setProgress("辨識完成：" + (best.rule ? best.rule.label : "") + " 信心度 " + (best.confidence || 0) + "%。" + suggest, score >= 95 ? false : true);
  }

  function startAutoRec() {
    if (state.autoTimer) return;
    if (!state.cameraOn) {
      setProgress("請先開啟攝影機，再啟用自動辨識。", true);
      return;
    }
    state.autoRec = true;
    if (els.btnAuto) els.btnAuto.setAttribute("aria-pressed", "true");
    if (els.btnAutoLabel) els.btnAutoLabel.textContent = "自動辨識：開";
    if (els.btnAuto) { els.btnAuto.classList.add("cam-btn-primary"); els.btnAuto.classList.remove("cam-btn-ghost"); }
    setProgress("自動辨識已開啟，每 3 秒自動擷取一次。", false);
    var tick = async function () {
      if (!state.autoRec) return;
      if (state.cameraOn && !state.ocrBusy) { await doCaptureAndRecognize(); }
      state.autoTimer = setTimeout(tick, 3000);
    };
    state.autoTimer = setTimeout(tick, 1500);
  }

  function stopAutoRec() {
    state.autoRec = false;
    if (state.autoTimer) { clearTimeout(state.autoTimer); state.autoTimer = null; }
    if (els.btnAuto) els.btnAuto.setAttribute("aria-pressed", "false");
    if (els.btnAutoLabel) els.btnAutoLabel.textContent = "自動辨識：關";
    if (els.btnAuto) { els.btnAuto.classList.remove("cam-btn-primary"); els.btnAuto.classList.add("cam-btn-ghost"); }
  }

  // ------- 歷史紀錄 ---------------------------------------------------------
  function loadRecords() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) { state.records = []; return; }
      var arr = JSON.parse(raw);
      state.records = Array.isArray(arr) ? arr.filter(Boolean) : [];
    } catch (_e) { state.records = []; }
  }
  function saveRecords() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.records.slice(0, MAX_HISTORY))); }
    catch (_e) {}
  }
  function addRecord(record) {
    var now = Date.now();
    var r = Object.assign({
      id: "r_" + now + "_" + Math.random().toString(36).slice(2, 8),
      createdAt: now, plate: "", type: "car", confidence: 0,
      image: "", source: "capture", ruleKey: "", ruleLabel: "",
    }, record || {});
    state.records.unshift(r);
    if (state.records.length > MAX_HISTORY) state.records = state.records.slice(0, MAX_HISTORY);
    saveRecords(); renderHistory();
  }
  function renderHistory() {
    if (!els.historyList) return;
    if (!state.records.length) {
      els.historyList.innerHTML = '<div class="empty-state">尚無辨識紀錄</div>'; return;
    }
    els.historyList.innerHTML = state.records.map(function (r) {
      var typeText = String(r.type || "car") === "moto" ? "機車" : "汽車";
      var badgeCls = String(r.type || "car") === "moto" ? "moto" : "car";
      var srcText = String(r.source || "capture") === "manual" ? "手動登錄" : "攝影辨識";
      var conf = Math.max(0, Math.min(100, Number(r.confidence) || 0));
      var display = formatPlate(r.plate) || "—";
      var thumb = r.image ? ("<img src=\"" + escapeHtml(r.image) + "\" alt=\"\" />") : "";
      var placeholderThumb = "<div style=\"width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:#9ca3af;font-weight:900;\">" + (typeText === "機車" ? "🏍️" : "🚗") + "</div>";
      var ruleTag = r.ruleLabel ? ("<span class=\"plate-badge\" style=\"margin-left:6px;background:rgba(255,255,255,0.6);color:#374151;border-color:#d1d5db;\">" + escapeHtml(r.ruleLabel) + "</span>") : "";
      return ("<div class=\"history-item\" data-id=\"" + escapeHtml(String(r.id || "")) + "\">" +
        "<div class=\"history-thumb\">" + (thumb || placeholderThumb) + "</div>" +
        "<div style=\"min-width:0;\">" +
          "<div style=\"display:flex;align-items:center;gap:8px;flex-wrap:wrap;\">" +
            "<div class=\"history-plate\">" + escapeHtml(display) + "</div>" +
            "<span class=\"plate-badge " + badgeCls + "\">" + typeText + "</span>" + ruleTag +
          "</div>" +
          "<div class=\"history-meta\">" + escapeHtml(formatDateTime(r.createdAt)) + " · " + escapeHtml(srcText) + (conf ? (" · 信心度 " + conf + "%") : "") + "</div>" +
        "</div>" +
        "<button class=\"cam-btn cam-btn-ghost\" type=\"button\" style=\"padding:0 10px;min-height:36px;\" data-del=\"" + escapeHtml(String(r.id || "")) + "\" aria-label=\"刪除紀錄\">" +
          "<svg viewBox=\"0 0 24 24\" stroke-linecap=\"round\" stroke-linejoin=\"round\" style=\"width:18px;height:18px;\"><polyline points=\"3 6 5 6 21 6\"/><path d=\"M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6\"/><path d=\"M10 11v6M14 11v6\"/><path d=\"M17 6V4a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v2\"/></svg>" +
        "</button></div>");
    }).join("");
    els.historyList.querySelectorAll("[data-del]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = String(btn.getAttribute("data-del") || "").trim();
        if (!id) return;
        var ok = confirm("確定要刪除此筆紀錄？");
        if (!ok) return;
        state.records = state.records.filter(function (r) { return String(r.id || "") !== id; });
        saveRecords(); renderHistory();
      });
    });
  }

  // ------- 事件綁定 --------------------------------------------------------
  function bindTabs() {
    if (!els.tabs) return;
    els.tabs.querySelectorAll(".tab-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        var tab = String(b.dataset.tab || "").trim();
        if (!tab) return;
        els.tabs.querySelectorAll(".tab-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
        var isCam = tab === "camera";
        if (els.cameraPanel) els.cameraPanel.classList.toggle("hidden", !isCam);
        if (els.historyPanel) els.historyPanel.classList.toggle("hidden", isCam);
        if (!isCam) renderHistory();
      });
    });
  }

  function bindTypeSwitch() {
    [els.typeCar, els.typeMoto].forEach(function (b) {
      if (!b) return;
      b.addEventListener("click", function () { switchResultType(String(b.dataset.type || "car")); });
    });
    if (els.resultTypeSwitch) {
      els.resultTypeSwitch.querySelectorAll("button").forEach(function (b) {
        b.addEventListener("click", function () { switchResultType(String(b.dataset.rtype || "car")); });
      });
    }
  }

  function bindCameraButtons() {
    if (els.btnToggle) {
      els.btnToggle.addEventListener("click", async function () {
        if (state.cameraOn) { closeCamera(); setProgress("攝影機已關閉。", false); }
        else { var ok = await openCamera(); if (ok) warmupTesseract(); }
      });
    }
    if (els.btnFacing) els.btnFacing.addEventListener("click", function () { switchFacing(); });
    if (els.btnCapture) {
      els.btnCapture.addEventListener("click", function () {
        if (!state.ocrWarm) warmupTesseract().then(function () { doCaptureAndRecognize(); });
        else doCaptureAndRecognize();
      });
    }
    if (els.btnAuto) {
      els.btnAuto.addEventListener("click", function () {
        if (!state.cameraOn) { setProgress("請先開啟攝影機再使用自動辨識。", true); return; }
        if (state.autoRec) stopAutoRec();
        else { if (!state.ocrWarm) warmupTesseract().then(function () { startAutoRec(); }); else startAutoRec(); }
      });
    }
  }

  function bindSaveButtons() {
    if (els.btnSave) {
      els.btnSave.addEventListener("click", function () {
        var raw = els.plateInput ? els.plateInput.value : "";
        var plate = normalizePlate(raw);
        if (!plate) { alert("請先辨識或在結果區的輸入框輸入車牌號碼。"); return; }
        var type = state.lastResult ? state.lastResult.type : state.currentType;
        var conf = state.lastResult ? state.lastResult.confidence : 0;
        var image = (els.capturedImg && !els.capturedImg.classList.contains("hidden")) ? els.capturedImg.src : "";
        var src = (state.lastResult && state.lastResult.plate) ? "capture" : "manual";
        var rule = state.lastResult && state.lastResult.rule;
        addRecord({ plate: plate, type: type, confidence: conf, image: image, source: src, ruleKey: rule ? rule.key : "", ruleLabel: rule ? rule.label : "" });
        setProgress("已儲存：" + formatPlate(plate) + "（" + (type === "moto" ? "機車" : "汽車") + "）", false);
        if (els.resultCard) els.resultCard.classList.add("hidden");
        state.lastResult = null;
      });
    }
    if (els.btnManual) {
      els.btnManual.addEventListener("click", function () {
        var raw = els.manualPlate ? els.manualPlate.value : "";
        var plate = normalizePlate(raw);
        if (!plate) { alert("請輸入車牌號碼。"); return; }
        var type = String(els.manualType ? els.manualType.value : "car");
        // 手動輸入仍嘗試匹配規則，存入 ruleLabel 方便識別
        var dash = formatPlate(plate);
        var match = matchTWFormat(dash);
        addRecord({ plate: dash, type: type, confidence: 0, image: "", source: "manual", ruleKey: match ? match.rule.key : "", ruleLabel: match ? match.rule.label : "" });
        if (els.manualPlate) els.manualPlate.value = "";
        setProgress("已手動登錄：" + formatPlate(plate) + "（" + (type === "moto" ? "機車" : "汽車") + "）", false);
      });
    }
    if (els.btnClearHistory) {
      els.btnClearHistory.addEventListener("click", function () {
        if (!state.records.length) return;
        var ok = confirm("確定要清空所有辨識紀錄？此動作無法復原。");
        if (!ok) return;
        state.records = []; saveRecords(); renderHistory();
      });
    }
  }

  function resolveCommunityId() {
    var STORAGE = "csp_active_community_v1", keyFromUrl = "", saved = "";
    try { keyFromUrl = String(new URLSearchParams(location.search).get("c") || "").trim(); } catch (_e) {}
    try { saved = String(localStorage.getItem(STORAGE) || "").trim(); } catch (_e) {}
    return keyFromUrl || saved || "default";
  }

  function onVisibility() {
    document.addEventListener("visibilitychange", function () { if (document.hidden && state.cameraOn) stopAutoRec(); });
    window.addEventListener("beforeunload", function () { closeCamera(false); });
  }

  function initHintForUnsupportedMedia() {
    if (!els.hint) return;
    var hasMD = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
    if (!hasMD) els.hint.textContent = "此瀏覽器不支援攝影機，請使用下方手動登錄";
  }

  function init() {
    elInit();
    state.currentCommunityId = resolveCommunityId();
    try {
      var fb = typeof firebase !== "undefined" ? firebase : null;
      if (fb && fb.auth && typeof fb.auth === "function") {
        try {
          var user = fb.auth().currentUser;
          if (user) state.currentUserId = String(user.uid || "");
          fb.auth().onAuthStateChanged(function (u) { state.currentUserId = u ? String(u.uid || "") : ""; });
        } catch (_e) {}
      }
    } catch (_e) {}
    loadRecords(); ensureEmbedLayout();
    bindTabs(); bindTypeSwitch(); bindCameraButtons(); bindSaveButtons();
    onVisibility(); renderHistory(); initHintForUnsupportedMedia();
    if (typeof Tesseract !== "undefined") setTimeout(function () { warmupTesseract(); }, 400);
    else {
      setProgress("OCR 引擎未載入（需連網）。仍可使用手動登錄。", true);
      flashErrorInCard("OCR 引擎 (Tesseract.js) 未從 CDN 載入。請檢查網路或關閉擋廣告套件後重新整理，仍可改以手動登錄輸入車牌。");
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
