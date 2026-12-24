/*!
 * lpr-core.js — 車牌辨識共用引擎 (LPR Core)
 * 由 parking-view.js 的辨識邏輯重整而來，供車牌辨識頁 (parking-view) 與車道辨識頁 (lane-recognize) 共用。
 * 對外介面：window.LPRCore
 *   - 純函式：normalizePlate / stripDash / formatPlate / matchTWFormat / TW_RULES
 *   - warmup(onProgress) -> Promise<boolean>
 *   - recognizePlate(dataUrl, { type, options, onProgress, onError }) -> Promise<best|null>
 *   - preprocessWithOptions(dataUrl, options, cb) -> 依調校參數前處理後之 dataURL
 *   - isWarm()
 *
 * 注意：本檔的台灣車牌規則、OCR 校正字典、多管線前處理與評分邏輯，
 *       係經多次調校（見 debug-plate-recognition-low-accuracy.md），修改務必謹慎。
 */
(function () {
  "use strict";

  var OCR_TIMEOUT_MS = 15000;
  var _busy = false;   // 內部辨識鎖
  var _warm = false;   // OCR 模組是否已預熱

  // ------- 台灣車牌格式規則 -------------------------------------------------
  // X: 英文 A-Z；Y: 數字 0-9；Z: 英數混合 A-Z0-9
  // 評分: perfect=100；格式符合但字元需修正時依修正數扣分
  var TW_RULES = [
    // --- 汽車 ---
    { key: "car-new",       label: "汽車·新型",       type: "car",  regex: /^[A-Z]{3}-[0-9]{4}$/,   perfect: 100, prefer: 8 },
    { key: "car-old-24",    label: "汽車·舊型 2-4",   type: "car",  regex: /^[A-Z]{2}-[0-9]{4}$/,   perfect: 95,  prefer: 5 },
    { key: "car-old-42",    label: "汽車·舊型 4-2",   type: "car",  regex: /^[0-9]{4}-[A-Z]{2}$/,   perfect: 95,  prefer: 5 },
    { key: "car-old-z4",    label: "汽車·舊型 ZZ-4",  type: "car",  regex: /^[A-Z0-9]{2}-[0-9]{4}$/, perfect: 90, prefer: 3 },
    { key: "car-old-4z",    label: "汽車·舊型 4-ZZ",  type: "car",  regex: /^[0-9]{4}-[A-Z0-9]{2}$/, perfect: 90, prefer: 3 },
    // --- 重型機車 ---
    { key: "hmoto-new",     label: "重機·新型",       type: "moto", regex: /^[A-Z]{3}-[0-9]{4}$/,   perfect: 100, prefer: 7 },
    { key: "hmoto-old-22",  label: "重機·舊型 2-2",   type: "moto", regex: /^[A-Z]{2}-[0-9]{2}$/,   perfect: 90,  prefer: 4 },
    { key: "hmoto-old-23",  label: "重機·舊型 2-3",   type: "moto", regex: /^[A-Z]{2}-[0-9]{3}$/,   perfect: 92,  prefer: 4 },
    { key: "hmoto-old-24",  label: "重機·舊型 2-4",   type: "moto", regex: /^[A-Z]{2}-[0-9]{4}$/,   perfect: 95,  prefer: 5 },
    // --- 一般機車 ---
    { key: "moto-new",      label: "機車·新型",       type: "moto", regex: /^[A-Z]{3}-[0-9]{4}$/,   perfect: 100, prefer: 6 },
    { key: "moto-old-33",   label: "機車·舊型 3-3",   type: "moto", regex: /^[A-Z]{3}-[0-9]{3}$/,   perfect: 92,  prefer: 4 },
    { key: "moto-old-z33",  label: "機車·舊型 Z3-3",  type: "moto", regex: /^[A-Z0-9]{3}-[0-9]{3}$/, perfect: 88, prefer: 2 },
  ];

  // 常見 OCR 誤辨校正 (針對台灣車牌字元)
  // 依位置 (字母區 or 數字區) 選擇優先校正方向
  // v305 數字救援：擴充字典 + 加入數字自身相似表 (3↔8, 6↔0 等)
  var OCR_CORRECT_LETTER = {
    "0": "O", "1": "I", "2": "Z", "3": "E", "4": "A", "5": "S",
    "6": "G", "7": "T", "8": "B", "9": "Q"
  };
  var OCR_CORRECT_DIGIT = {
    "O": "0", "Q": "0", "D": "0", "C": "0", "U": "0",
    "I": "1", "L": "1",
    "Z": "2",
    "E": "3", "F": "3",
    "A": "4", "H": "4", "V": "4",
    "S": "5",
    "G": "6",
    "T": "7", "Y": "7",
    "B": "8", "X": "8",
    "P": "9", "R": "9"
  };
  // 數字自身相似 (OCR 常把 3 看成 8、6 看成 0、5 看成 6 等) — v305 新增
  var DIGIT_SELF_SIMILAR = {
    "0": ["6", "8", "9"],
    "3": ["8", "5"],
    "5": ["3", "6", "8"],
    "6": ["0", "5", "8"],
    "8": ["0", "3", "5", "6", "9"],
    "9": ["0", "8", "4"],
    "2": ["7"],
    "7": ["2", "1"]
  };
  var OCR_CORRECT_ALNUM = Object.assign({}, OCR_CORRECT_DIGIT, OCR_CORRECT_LETTER);

  // ------- 車牌字串正規化 / 格式化 / 校正 ------------------------------------
  function normalizePlate(raw) {
    var s = String(raw || "").trim().toUpperCase();
    s = s.replace(/[^A-Z0-9\-]/g, "");
    if (s.length > 12) s = s.slice(0, 12);
    return s;
  }

  function stripDash(plate) {
    return String(plate || "").replace(/[^A-Z0-9]/g, "").toUpperCase();
  }

  // 自動在正確位置插入 "-" (若尚未有)，並回傳格式化字串
  function formatPlate(rawPlate) {
    var p = stripDash(rawPlate);
    if (!p) return "";
    // 候選位置逐一嘗試，回傳第一個能通過台灣車牌規則的組合
    var candidates = [];
    var len = p.length;
    if (len >= 4 && len <= 8) {
      for (var d = 2; d <= 5; d++) {
        if (d < len) candidates.push(p.slice(0, d) + "-" + p.slice(d));
      }
    }
    candidates.push(p);
    var best = null; var bestScore = -1;
    for (var i = 0; i < candidates.length; i++) {
      var r = matchTWFormat(candidates[i]);
      if (r && r.score > bestScore) { best = candidates[i]; bestScore = r.score; }
    }
    if (best) return best;
    // 完全無匹配時，依長度給合理預設分隔
    if (len === 4) return p;
    if (len === 5) return p.slice(0, 2) + "-" + p.slice(2);
    if (len === 6) return p.slice(0, 2) + "-" + p.slice(2);
    if (len === 7) return p.slice(0, 3) + "-" + p.slice(3);
    if (len === 8) return p.slice(0, 4) + "-" + p.slice(4);
    return p;
  }

  // 在候選字串上嘗試插入 dash 的各種位置，回傳所有合法候選
  function tryAllDashes(noDash) {
    var s = String(noDash || "").toUpperCase();
    if (!s) return [];
    var out = [s];
    for (var d = 1; d < s.length; d++) {
      out.push(s.slice(0, d) + "-" + s.slice(d));
    }
    return out;
  }

  // 比對 TW_RULES 並計算分數
  function matchTWFormat(plateWithDash) {
    if (!plateWithDash) return null;
    var best = null;
    for (var i = 0; i < TW_RULES.length; i++) {
      var rule = TW_RULES[i];
      if (rule.regex.test(plateWithDash)) {
        var s = rule.perfect + (rule.prefer || 0);
        if (!best || s > best.score) {
          best = { score: s, rule: rule, plate: plateWithDash, edits: 0 };
        }
      }
    }
    return best;
  }

  // 對字母區 / 數字區 做 OCR 校正 (依規則欄位屬性)
  // v305 數字救援：改為二階遞迴 (最多 2 次) 直到穩定
  // v306 救援：混合區 [A-Z0-9] 停用單向校正 (避免合法字母 A/P 被強轉 4/9 造成全錯)
  function applyCorrectionByRule(noDash, rule) {
    if (!rule) return noDash;
    var plateWithDash = formatPlateByRule(noDash, rule);
    if (!plateWithDash) return noDash;
    var leftP = rule.regex.source.split("-")[0];
    var rightP = rule.regex.source.split("-")[1];
    var leftIsLetterOnly = /\[A-Z\]/.test(leftP) && !/0-9/.test(leftP);
    var leftIsDigitOnly = /\[0-9\]/.test(leftP) && !/A-Z/.test(leftP);
    var rightIsLetterOnly = /\[A-Z\]/.test(rightP) && !/0-9/.test(rightP);
    var rightIsDigitOnly = /\[0-9\]/.test(rightP) && !/A-Z/.test(rightP);
    function correctOne(plate) {
      var parts = plate.split("-");
      if (parts.length !== 2) return plate;
      var left = parts[0].split("").map(function (ch) {
        if (leftIsLetterOnly) return OCR_CORRECT_LETTER[ch] || ch;
        if (leftIsDigitOnly)  return OCR_CORRECT_DIGIT[ch]  || ch;
        // v306 救援：混合區 [A-Z0-9] 不做任何單向校正 (保留原字元)
        return ch;
      }).join("");
      var right = parts[1].split("").map(function (ch) {
        if (rightIsLetterOnly) return OCR_CORRECT_LETTER[ch] || ch;
        if (rightIsDigitOnly)  return OCR_CORRECT_DIGIT[ch]  || ch;
        // v306 救援：混合區不校正
        return ch;
      }).join("");
      return left + "-" + right;
    }
    var last = plateWithDash;
    for (var i = 0; i < 2; i++) {
      var next = correctOne(last);
      if (next === last) break;
      last = next;
    }
    return last;
  }

  // v305 數字救援：針對數字區做「自身相似替換」產生多路徑候選 (3↔8, 6↔0 等)
  // 為避免組合爆炸，一次只替換 1 個字元，最多回傳 3 個候選
  function generateDigitSimilar(plateWithDash, rule) {
    if (!plateWithDash || !rule) return [];
    var parts = plateWithDash.split("-");
    if (parts.length !== 2) return [];
    var rightP = rule.regex.source.split("-")[1];
    var leftP = rule.regex.source.split("-")[0];
    var rightLD = /\[0-9\]/.test(rightP) && !/A-Z/.test(rightP);
    var leftLD = /\[0-9\]/.test(leftP) && !/A-Z/.test(leftP);
    if (!rightLD && !leftLD) return [];
    var out = [];
    var targets = [];
    if (leftLD) {
      for (var li = 0; li < parts[0].length; li++) {
        var lc = parts[0][li];
        if (DIGIT_SELF_SIMILAR[lc]) {
          DIGIT_SELF_SIMILAR[lc].forEach(function (alt) {
            targets.push({ side: "L", idx: li, from: lc, to: alt });
          });
        }
      }
    }
    if (rightLD) {
      for (var ri = 0; ri < parts[1].length; ri++) {
        var rc = parts[1][ri];
        if (DIGIT_SELF_SIMILAR[rc]) {
          DIGIT_SELF_SIMILAR[rc].forEach(function (alt) {
            targets.push({ side: "R", idx: ri, from: rc, to: alt });
          });
        }
      }
    }
    for (var t = 0; t < Math.min(targets.length, 3); t++) {
      var tv = targets[t];
      var lp = parts[0].split(""), rp = parts[1].split("");
      if (tv.side === "L") lp[tv.idx] = tv.to;
      else rp[tv.idx] = tv.to;
      out.push(lp.join("") + "-" + rp.join(""));
    }
    return out;
  }

  // 依規則長度在對的位置插入 dash
  function formatPlateByRule(noDash, rule) {
    if (!rule) return formatPlate(noDash);
    var s = stripDash(noDash);
    // 以規則: A{B}-C{D} 求出 dash 應插入位置 = 左側長度量
    var src = rule.regex.source;
    var m = src.match(/^(.+?)-(.+)$/);
    if (!m) return s;
    var leftLen = avgQuantifierLen(m[1]);
    var rightLen = avgQuantifierLen(m[2]);
    var total = leftLen + rightLen;
    if (s.length < total) return null;
    // 若 s 太長，從中切長度最接近的 window
    if (s.length > total) {
      var bestWin = null; var bestDist = Infinity;
      for (var i = 0; i <= s.length - total; i++) {
        var w = s.slice(i, i + total);
        var d = 0;
        // 與規則字元屬性差異 (字母區要有字母，數字區要有數字)
        for (var k = 0; k < total; k++) {
          var c = w[k]; var isL = /[A-Z]/.test(c); var isD = /[0-9]/.test(c);
          var wantL = k < leftLen;
          if (wantL && !isL && leftLenPartIsLetter(rule)) d += 1.5;
          if (wantL && !isD && leftLenPartIsDigit(rule))  d += 1.5;
          if (!wantL && !isD && rightLenPartIsDigit(rule)) d += 1.5;
          if (!wantL && !isL && rightLenPartIsLetter(rule)) d += 1.5;
        }
        if (d < bestDist) { bestDist = d; bestWin = w; }
      }
      s = bestWin || s.slice(0, total);
    }
    return s.slice(0, leftLen) + "-" + s.slice(leftLen);
  }
  function leftLenPartIsLetter(rule){return /^\[A-Z\]/.test(rule.regex.source);}
  function leftLenPartIsDigit(rule){return /^\[0-9\]/.test(rule.regex.source);}
  function rightLenPartIsDigit(rule){return /-\[0-9\]/.test(rule.regex.source);}
  function rightLenPartIsLetter(rule){return /-\[A-Z\]/.test(rule.regex.source);}

  // 解析 [X]{N} 形式得到長度 (取最大值)
  function avgQuantifierLen(patternPart) {
    var m = patternPart.match(/\{(\d+)(?:,(\d+))?\}/);
    if (!m) return 1;
    return m[2] ? parseInt(m[2], 10) : parseInt(m[1], 10);
  }

  // ------- 圖像預處理 (提升 OCR 辨識率) ---------------------------------------
  // pipeline 名稱：
  //  - original  : 原圖裁切 (對比良好的白牌)
  //  - gray      : 灰階 + 自動對比 (一般路燈/陰影)
  //  - bw        : 灰階 + Otsu 二值化 (白底黑字或黑底白字反轉)
  //  - enhance2x : 灰階 + 雙線性放大 2x + 對比增強 + 輕度銳化 (Tesseract 最佳字元大小 30-50px)
  //  - enhance3x : 灰階 + 雙線性放大 3x + 對比增強 + 輕度銳化 (低解析度／遠距離車牌補強)
  function preprocessImage(dataUrl, pipelineName, callback) {
    var img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = function () {
      try {
        var out = applyPipeline(img, pipelineName);
        callback(null, out);
      } catch (e) { callback(e, null); }
    };
    img.onerror = function (e) { callback(e, null); };
    img.src = dataUrl;
  }

  function applyPipeline(img, name) {
    var src = document.createElement("canvas");
    src.width = img.naturalWidth || img.width;
    src.height = img.naturalHeight || img.height;
    var sctx = src.getContext("2d");
    if (!sctx) return null;
    sctx.drawImage(img, 0, 0, src.width, src.height);
    if (name === "original") return src.toDataURL("image/png");

    var data = sctx.getImageData(0, 0, src.width, src.height);
    var w = data.width; var h = data.height;
    var px = data.data;
    var gray = new Uint8ClampedArray(w * h);

    // 灰階 (Rec. 709)
    for (var i = 0, j = 0; i < px.length; i += 4, j++) {
      gray[j] = (px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722) | 0;
    }

    if (name === "gray") {
      // 自動對比：丟頭尾 1% 後拉伸到 0-255
      stretchContrast(gray, 1);
      writeBackGray(px, gray, w, h);
      sctx.putImageData(data, 0, 0);
      return src.toDataURL("image/png");
    }

    if (name === "bw") {
      stretchContrast(gray, 1);
      var t = otsuThreshold(gray, w, h);
      // 多數車牌白底黑字：若前景(字)平均比背景亮，代表黑底白字 → 反轉
      invertIfNeeded(px, gray, w, h, t);
      sctx.putImageData(data, 0, 0);
      return src.toDataURL("image/png");
    }

    if (name === "enhance2x") {
      stretchContrast(gray, 1.6);  // v309 準確率 3：對比從 1.3 → 1.6 (+23%，數字圓弧/尖角更銳利
      writeBackGray(px, gray, w, h);
      sctx.putImageData(data, 0, 0);
      var dst = document.createElement("canvas");
      dst.width = w * 2; dst.height = h * 2;
      var dctx = dst.getContext("2d");
      if (!dctx) return src.toDataURL("image/png");
      dctx.imageSmoothingEnabled = true;
      dctx.imageSmoothingQuality = "high";
      dctx.drawImage(src, 0, 0, dst.width, dst.height);
      // v309 準確率 3：銳化強度 +30% (5x → 6.5x，數字 3/8、0/6、1/7 邊緣更清晰
      unsharp(dctx, dst.width, dst.height, 6.5);
      return dst.toDataURL("image/png");
    }

    if (name === "enhance3x") {
      // 低解析度／遠距離車牌：放大 3x 讓字元高度更接近 Tesseract 最佳區間
      stretchContrast(gray, 1.6);
      writeBackGray(px, gray, w, h);
      sctx.putImageData(data, 0, 0);
      var dst3 = document.createElement("canvas");
      dst3.width = w * 3; dst3.height = h * 3;
      var dctx3 = dst3.getContext("2d");
      if (!dctx3) return src.toDataURL("image/png");
      dctx3.imageSmoothingEnabled = true;
      dctx3.imageSmoothingQuality = "high";
      dctx3.drawImage(src, 0, 0, dst3.width, dst3.height);
      unsharp(dctx3, dst3.width, dst3.height, 6.5);
      return dst3.toDataURL("image/png");
    }
    return src.toDataURL("image/png");
  }

  function stretchContrast(gray, percent) {
    var hist = new Uint32Array(256);
    for (var i = 0; i < gray.length; i++) hist[gray[i]]++;
    var total = gray.length;
    var cut = (total * (percent || 1) / 100) | 0;
    var lo = 0; var acc = 0;
    for (lo = 0; lo < 256; lo++) { if (acc + hist[lo] >= cut) break; acc += hist[lo]; }
    var hi = 255; acc = 0;
    for (hi = 255; hi >= 0; hi--) { if (acc + hist[hi] >= cut) break; acc += hist[hi]; }
    if (hi <= lo) return;
    var scale = 255 / (hi - lo);
    for (var k = 0; k < gray.length; k++) {
      var v = gray[k];
      if (v < lo) gray[k] = 0;
      else if (v > hi) gray[k] = 255;
      else gray[k] = ((v - lo) * scale) | 0;
    }
  }

  function otsuThreshold(gray, w, h) {
    var hist = new Uint32Array(256);
    var total = w * h;
    for (var i = 0; i < total; i++) hist[gray[i]]++;
    var sum = 0; for (var t = 0; t < 256; t++) sum += t * hist[t];
    var sumB = 0; var wB = 0; var max = 0; var threshold = 128;
    for (var t2 = 0; t2 < 256; t2++) {
      wB += hist[t2]; if (wB === 0) continue;
      var wF = total - wB; if (wF === 0) break;
      sumB += t2 * hist[t2];
      var mB = sumB / wB;
      var mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > max) { max = between; threshold = t2; }
    }
    return threshold;
  }

  function invertIfNeeded(px, gray, w, h, threshold) {
    // 計算 4 個角落平均 (背景) 與中央 60% 區域平均
    var corners = [0, w - 1, (h - 1) * w, w * h - 1];
    var bgSum = 0;
    for (var i = 0; i < corners.length; i++) bgSum += gray[corners[i]];
    var bgAvg = bgSum / corners.length;
    var cxS = Math.floor(w * 0.2), cxE = Math.floor(w * 0.8);
    var cyS = Math.floor(h * 0.2), cyE = Math.floor(h * 0.8);
    var fgSum = 0, fgN = 0;
    for (var y = cyS; y < cyE; y++) {
      for (var x = cxS; x < cxE; x++) { fgSum += gray[y * w + x]; fgN++; }
    }
    var fgAvg = fgN ? fgSum / fgN : bgAvg;
    var bgLighter = bgAvg > fgAvg;
    for (var j = 0, k2 = 0; j < px.length; j += 4, k2++) {
      var v = gray[k2] <= threshold ? 0 : 255;
      if (!bgLighter) v = 255 - v; // 反轉為白底黑字
      px[j] = px[j + 1] = px[j + 2] = v;
    }
  }

  function writeBackGray(px, gray, w, h) {
    for (var i = 0, j = 0; i < px.length; i += 4, j++) {
      px[i] = px[i + 1] = px[i + 2] = gray[j];
    }
  }

  function unsharp(ctx, w, h, strength) {
    var k = strength || 5;
    var img = ctx.getImageData(0, 0, w, h);
    var src = img.data;
    var copy = new Uint8ClampedArray(src);
    // 簡化版 3x3 銳化: kernel center=5, 四鄰=-1
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        for (var c = 0; c < 3; c++) {
          var i = ((y * w + x) * 4) + c;
          var v = k * copy[i]
            - copy[i - 4] - copy[i + 4]
            - copy[i - w * 4] - copy[i + w * 4];
          if (v < 0) v = 0; else if (v > 255) v = 255;
          src[i] = v | 0;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // ------- 辨識調校前處理 (與在地 LPR 服務相同的運算順序) --------------------
  // options: { grayscale:bool, contrast:number(1=不變), invert:bool, binarize:bool, threshold:number }
  function hasActiveOptions(o) {
    if (!o || typeof o !== "object") return false;
    return !!(o.grayscale || o.binarize || o.invert ||
      (typeof o.contrast === "number" && o.contrast !== 1));
  }
  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  function applyOptionsToCanvas(img, options) {
    var src = document.createElement("canvas");
    src.width = img.naturalWidth || img.width;
    src.height = img.naturalHeight || img.height;
    var ctx = src.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, src.width, src.height);
    if (!hasActiveOptions(options)) return src.toDataURL("image/png");
    var o = options || {};
    var contrast = typeof o.contrast === "number" ? o.contrast : 1;
    var threshold = typeof o.threshold === "number" ? o.threshold : 60;
    var needGray = !!(o.grayscale || o.binarize);
    var d = ctx.getImageData(0, 0, src.width, src.height);
    var px = d.data;
    for (var i = 0; i < px.length; i += 4) {
      var r = px[i], g = px[i + 1], b = px[i + 2];
      if (needGray) { var gy = Math.round(0.299 * r + 0.587 * g + 0.114 * b); r = g = b = gy; }
      if (contrast !== 1) {
        r = clamp255(Math.round((r - 128) * contrast + 128));
        g = clamp255(Math.round((g - 128) * contrast + 128));
        b = clamp255(Math.round((b - 128) * contrast + 128));
      }
      if (o.invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
      if (o.binarize) { var y2 = Math.round(0.299 * r + 0.587 * g + 0.114 * b); var v = y2 <= threshold ? 0 : 255; r = g = b = v; }
      px[i] = r; px[i + 1] = g; px[i + 2] = b;
    }
    ctx.putImageData(d, 0, 0);
    return src.toDataURL("image/png");
  }

  // 依調校參數對影像做前處理，回傳 dataURL（供預覽與 Tesseract 自訂管線使用）
  function preprocessWithOptions(dataUrl, options, callback) {
    var img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = function () {
      try { callback(null, applyOptionsToCanvas(img, options)); }
      catch (e) { callback(e, null); }
    };
    img.onerror = function (e) { callback(e, null); };
    img.src = dataUrl;
  }

  // ------- OCR 工作器 / 逾時 -------------------------------------------------
  function promiseWithTimeout(promise, ms, message) {
    return new Promise(function (resolve, reject) {
      var timedOut = false;
      var timer = setTimeout(function () { timedOut = true; reject(new Error(message || "作業逾時")); }, ms);
      Promise.resolve(promise).then(
        function (val) { if (!timedOut) { clearTimeout(timer); resolve(val); } },
        function (err) { if (!timedOut) { clearTimeout(timer); reject(err); } }
      );
    });
  }

  async function createOCRWorker(loggerFn, whitelistOverride) {
    var worker = await Tesseract.createWorker("eng", 1, { logger: loggerFn || function () {} });
    // 關鍵：只允許車牌會出現的字元 (A-Z 與 0-9)，大幅排除雜訊
    var letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var digits = "0123456789";
    var whitelist = whitelistOverride || (letters + digits + "-");
    try {
      await worker.setParameters({
        tessedit_char_whitelist: whitelist,
        preserve_interword_spaces: "1",
        tessedit_pageseg_mode: "7",           // 將整張圖視為「單行文字」，對車牌短字串最穩健 (v303 PSM 8 太過極端，導致全無輸出)
        // v309 速度 2：關閉 4 個 dawg 字典 (系統/頻率/標點/數字) — whitelist 已足夠，節省 20~40% OCR 運算時間
        load_system_dawg: "0",
        load_freq_dawg: "0",
        load_punc_dawg: "0",
        load_number_dawg: "0",
      });
    } catch (_e) {}
    return worker;
  }

  async function runSingleOCR(dataUrl, progressLabel, logger) {
    if (typeof Tesseract === "undefined") return null;
    var worker = null;
    try {
      worker = await promiseWithTimeout(
        createOCRWorker(logger),
        OCR_TIMEOUT_MS,
        progressLabel + " 逾時"
      );
      var res = await promiseWithTimeout(
        worker.recognize(dataUrl),
        OCR_TIMEOUT_MS,
        progressLabel + " 逾時"
      );
      try { await worker.terminate(); } catch {}
      worker = null;
      _warm = true;
      return res.data;
    } catch (err) {
      try { if (worker) await worker.terminate(); } catch {}
      throw err;
    } finally {
      try { if (worker) await worker.terminate(); } catch {}
    }
  }

  // 以指定白名單 OCR 單張圖（純字母 or 純數字）
  async function runOCRWithWhitelist(dataUrl, whitelist, progressLabel, logger) {
    if (typeof Tesseract === "undefined") return null;
    var worker = null;
    try {
      worker = await promiseWithTimeout(
        createOCRWorker(logger, whitelist),
        OCR_TIMEOUT_MS,
        progressLabel + " 逾時"
      );
      var res = await promiseWithTimeout(
        worker.recognize(dataUrl),
        OCR_TIMEOUT_MS,
        progressLabel + " 逾時"
      );
      try { await worker.terminate(); } catch {}
      worker = null;
      _warm = true;
      return res.data;
    } catch (err) {
      try { if (worker) await worker.terminate(); } catch {}
      return null;
    } finally {
      try { if (worker) await worker.terminate(); } catch {}
    }
  }

  // 將車牌圖切成左右兩半：左半用純字母白名單 OCR、右半用純數字白名單 OCR。
  // 從根本消除 O↔0、I↔1、B↔8 等字母/數字混淆，大幅提升台灣車牌辨識率。
  // splitRatios: 左側寬度佔比（車牌左側通常為字母區）
  // 0.33≈2-4 牌、0.40≈3-4 牌(略偏左)、0.50≈3-3 機車牌
  var SPLIT_RATIOS = [0.33, 0.40, 0.50];
  async function runSplitOCR(dataUrl, onProgress) {
    var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var DIGITS = "0123456789";
    var img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise(function (resolve, reject) {
      img.onload = resolve;
      img.onerror = reject;
      img.src = dataUrl;
    });
    var W = img.naturalWidth || img.width;
    var H = img.naturalHeight || img.height;
    if (!W || !H) return [];
    // 只建立 2 個 worker（字母、數字各一），重複使用以節省載入語言資料的時間
    var letterWorker = null, digitWorker = null;
    try {
      letterWorker = await createOCRWorker(function () {}, LETTERS);
      digitWorker = await createOCRWorker(function () {}, DIGITS);
    } catch (_e) {
      try { if (letterWorker) await letterWorker.terminate(); } catch {}
      try { if (digitWorker) await digitWorker.terminate(); } catch {}
      return [];
    }
    var results = [];
    try {
      for (var ri = 0; ri < SPLIT_RATIOS.length; ri++) {
        var ratio = SPLIT_RATIOS[ri];
        var lw = Math.max(8, Math.round(W * ratio));
        var rw = W - lw;
        if (rw < 8) continue;
        // 左半（字母區）
        var lc = document.createElement("canvas");
        lc.width = lw; lc.height = H;
        var lctx = lc.getContext("2d");
        if (!lctx) continue;
        lctx.imageSmoothingEnabled = true;
        lctx.imageSmoothingQuality = "high";
        lctx.drawImage(img, 0, 0, lw, H, 0, 0, lw, H);
        // 右半（數字區）
        var rc = document.createElement("canvas");
        rc.width = rw; rc.height = H;
        var rctx = rc.getContext("2d");
        if (!rctx) continue;
        rctx.imageSmoothingEnabled = true;
        rctx.imageSmoothingQuality = "high";
        rctx.drawImage(img, lw, 0, rw, H, 0, 0, rw, H);
        onProgress("分開辨識 (" + (ri + 1) + "/" + SPLIT_RATIOS.length + ") ...", true);
        var lData = lc.toDataURL("image/png");
        var rData = rc.toDataURL("image/png");
        var lRes = null, rRes = null;
        try { lRes = await letterWorker.recognize(lData); } catch (_eL) {}
        try { rRes = await digitWorker.recognize(rData); } catch (_eR) {}
        var lText = ((lRes && lRes.data && lRes.data.text) || "").replace(/[^A-Z]/g, "");
        var rText = ((rRes && rRes.data && rRes.text) || "").replace(/[^0-9]/g, "");
        var lConf = lRes && lRes.data && typeof lRes.data.confidence === "number" ? lRes.data.confidence : 0;
        var rConf = rRes && rRes.data && typeof rRes.data.confidence === "number" ? rRes.data.confidence : 0;
        var conf = (lConf + rConf) / 2;
        // 組合：字母-數字（台灣車牌左側字母、右側數字）
        if (lText.length >= 2 && rText.length >= 2) {
          results.push({ text: lText + "-" + rText, confidence: conf, side: "LR" });
        }
        // 也嘗試反過來：數字-字母（舊型 4-2 車牌）
        if (rText.length >= 2 && lText.length >= 2) {
          results.push({ text: rText + "-" + lText, confidence: conf, side: "RL" });
        }
      }
    } finally {
      try { if (letterWorker) await letterWorker.terminate(); } catch {}
      try { if (digitWorker) await digitWorker.terminate(); } catch {}
    }
    return results;
  }

  // 預熱 OCR 模組 (首次載入語言資料較久)
  async function warmup(onProgress) {
    onProgress = typeof onProgress === "function" ? onProgress : function () {};
    if (typeof Tesseract === "undefined") return false;
    if (_warm) return true;
    onProgress("正在準備 OCR 模組（首次啟動較久，請稍候）...", true);
    try {
      var worker = await promiseWithTimeout(
        createOCRWorker(function () {}),
        OCR_TIMEOUT_MS,
        "OCR 模組預備逾時"
      );
      try { await worker.terminate(); } catch (_e) {}
      _warm = true;
      return true;
    } catch (err) {
      onProgress("OCR 模組預備失敗：" + (err && err.message ? err.message : err), true);
      return false;
    }
  }

  // ------- 多路徑 OCR 主流程 ----------------------------------------------
  // opts: { type: "car"|"moto", onProgress(msg, active), onError(msg) }
  async function recognizePlate(originalDataUrl, opts) {
    opts = opts || {};
    var type = opts.type || "car";
    var onProgress = typeof opts.onProgress === "function" ? opts.onProgress : function () {};
    var onError = typeof opts.onError === "function" ? opts.onError : function () {};
    if (_busy) return null;
    if (typeof Tesseract === "undefined") {
      onProgress("OCR 模組尚未載入；請確認網路連線後重新整理頁面。", true);
      onError("OCR 引擎 (Tesseract.js) 無法載入。請確認：1) 裝置有網際網路 2) 未被擋廣告套件擋下 jsdelivr CDN。");
      return null;
    }
    _busy = true;
    try {
      // 僅保留辨識度最高的 2 組「高解析」管線：放大 2x / 3x + 對比增強 + 銳化
      // （Tesseract 最佳字元高度 30-50px，放大後數字圓弧/尖角最清晰）
      var processed = {};
      var pipelines = ["enhance2x", "enhance3x"];
      // 若有「辨識調校」參數：先加入自訂前處理管線並優先嘗試，符合調校預期就直接採用
      if (hasActiveOptions(opts.options)) {
        var customData = await new Promise(function (resolve) {
          preprocessWithOptions(originalDataUrl, opts.options, function (e, d) { resolve(e ? null : d); });
        });
        if (customData) { processed.custom = customData; pipelines = ["custom"].concat(pipelines); }
      }
      onProgress("正在做高解析圖像前處理並辨識 (1/" + pipelines.length + ")...", true);
      for (var i = 0; i < pipelines.length; i++) {
        var name = pipelines[i];
        if (processed[name]) continue;
        processed[name] = await new Promise(function (resolve) {
          preprocessImage(originalDataUrl, name, function (e, d) { resolve(e ? null : d); });
        });
        if (!processed[name]) processed[name] = originalDataUrl;
      }

      // 依序對每個 pipeline OCR；若有任一達到完美匹配（高分），提前中斷
      var allCandidates = [];
      var perfect = false;
      for (var k2 = 0; k2 < pipelines.length; k2++) {
        var pn = pipelines[k2];
        var label = "辨識 (" + (k2 + 1) + "/" + pipelines.length + ") - " + pn;
        onProgress(label + " ...", true);
        try {
          var d = await runSingleOCR(processed[pn], label, function (m) {
            if (m && m.status && typeof m.progress === "number") {
              var pct = Math.round(m.progress * 100);
              onProgress(label + " " + pct + "%", true);
            }
          });
          var agg = aggregateCandidates(d ? d.text : "", d ? d.confidence : 0, pn, type);
          for (var j = 0; j < agg.length; j++) allCandidates.push(agg[j]);
          // 提早中斷條件: 已出現 score >= 90 的高信心候選
          for (var m = 0; m < agg.length; m++) {
            if (agg[m].score && agg[m].score >= 80) { perfect = true; break; } // v309 速度 1：提早中斷門檻 90→80，節省後續 2~3 次 OCR
          }
          if (perfect) break;
        } catch (eOcr) { /* 繼續其他 pipeline */ }
      }

      // 英文與數字分開辨識：將車牌圖切成字母區與數字區，分別以純字母／純數字白名單 OCR。
      // 這能從根本消除 O↔0、I↔1、B↔8 等字母/數字混淆，是台灣車牌高正確率的關鍵。
      if (!perfect) {
        try {
          onProgress("正在進行英文/數字分開辨識...", true);
          var splitRes = await runSplitOCR(processed.enhance2x || originalDataUrl, onProgress);
          for (var si = 0; si < splitRes.length; si++) {
            var sr = splitRes[si];
            var sAgg = aggregateCandidates(sr.text, sr.confidence, "split-" + sr.side, type);
            for (var sj = 0; sj < sAgg.length; sj++) allCandidates.push(sAgg[sj]);
          }
        } catch (_eSplit) { /* 分開辨識失敗不影響主流程 */ }
      }

      // 用台灣車牌規則 + OCR 信心度 選出最佳
      var chosen = chooseBestPlate(allCandidates, type);
      return chosen;
    } finally {
      _busy = false;
    }
  }

  // 從 OCR 文字 (可能多行) 萃取出候選車牌 (帶評分)
  function aggregateCandidates(rawText, ocrConfidence, pipeline, type) {
    var text = String(rawText || "");
    var lines = text.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    var rawSeeds = [];
    lines.forEach(function (line) {
      var l = line.toUpperCase();
      rawSeeds.push(l);
      var tokens = l.split(/\s+/).filter(Boolean);
      tokens.forEach(function (t) { rawSeeds.push(t); });
      var segs = l.split(/[^\w\-]+/).filter(Boolean);
      segs.forEach(function (s) { rawSeeds.push(s); });
      // 去除所有分隔，再嘗試每個 dash 位置
      var joined = l.replace(/[^A-Z0-9]/g, "");
      if (joined.length >= 4 && joined.length <= 9) {
        var dss = tryAllDashes(joined);
        dss.forEach(function (ds) { rawSeeds.push(ds); });
        // 滑動視窗: 車牌 5~8 字元，若太長取子字串
        for (var w = 4; w <= 8; w++) {
          for (var i = 0; i + w <= joined.length; i++) {
            var sub = joined.slice(i, i + w);
            rawSeeds.push(sub);
            var subDash = tryAllDashes(sub);
            subDash.forEach(function (sd) { rawSeeds.push(sd); });
          }
        }
      }
      // 英文與數字分開：把整行的字母與數字分別抽出，再以「字母-數字」「數字-字母」組合嘗試
      // 解決 OCR 把 O 看成 0、I 看成 1、B 看成 8 等混淆後，位置仍可對應的情況
      var onlyLetters = l.replace(/[^A-Z]/g, "");
      var onlyDigits = l.replace(/[^0-9]/g, "");
      if (onlyLetters.length >= 2 && onlyDigits.length >= 2) {
        // 字母在前、數字在後（台灣車牌主流）
        rawSeeds.push(onlyLetters + "-" + onlyDigits);
        // 數字在前、字母在後（舊型 4-2 車牌）
        rawSeeds.push(onlyDigits + "-" + onlyLetters);
        // 也嘗試字母/數字截短到常見長度（3-4、2-4、4-2 等）
        var letterLens = [2, 3];
        var digitLens = [2, 3, 4];
        for (var ll = 0; ll < letterLens.length; ll++) {
          var ln = letterLens[ll];
          if (onlyLetters.length < ln) continue;
          for (var dl = 0; dl < digitLens.length; dl++) {
            var dn = digitLens[dl];
            if (onlyDigits.length < dn) continue;
            rawSeeds.push(onlyLetters.slice(0, ln) + "-" + onlyDigits.slice(0, dn));
            rawSeeds.push(onlyDigits.slice(0, dn) + "-" + onlyLetters.slice(0, ln));
          }
        }
      }
    });

    // 對每個 seed: 正規化 → 嘗試每條規則 → 套用字元校正 → 重新比對規則算分
    var results = [];
    var seen = {};
    for (var s = 0; s < rawSeeds.length; s++) {
      var seed = rawSeeds[s];
      var norm = normalizePlate(seed);
      if (!norm) continue;
      var noDash = stripDash(norm);
      if (noDash.length < 4 || noDash.length > 9) continue;
      // 台灣車牌必含至少一個英文字母；全數字字串必為攝影機 OSD 日期時間戳，直接排除
      if (!/[A-Z]/.test(noDash)) continue;

      // 針對每條規則: 嘗試依格式長度切 dash → 校正字母/數字區 → 重新評分
      for (var r = 0; r < TW_RULES.length; r++) {
        var rule = TW_RULES[r];
        var byRule = formatPlateByRule(noDash, rule);
        if (!byRule) continue;
        var corrected = applyCorrectionByRule(noDash, rule);
        var candidates2 = [byRule, corrected];
        // 也嘗試 "未校正但 formatPlate 產生的版本"
        var fp = formatPlate(noDash);
        if (fp && candidates2.indexOf(fp) === -1) candidates2.push(fp);
        // v309 準確率 4：generateDigitSimilar 本身 L230 有 rightLD/leftLD 純數字區防護，且 v308 已撤銷型別加分，故安全開啟
        // 只作用在純數字區 (8/6、0/9、3/8 混淆替換產生多路徑候選，最多 3 個，解決 v304 數字準確率低的症狀)
        var sims = generateDigitSimilar(corrected, rule);
        for (var si = 0; si < sims.length; si++) {
          if (candidates2.indexOf(sims[si]) === -1) candidates2.push(sims[si]);
        }

        for (var k = 0; k < candidates2.length; k++) {
          var plate = candidates2[k];
          var match = matchTWFormat(plate);
          if (!match) continue;
          // 計算原始 OCR 到最終字串的字元編輯距離 (字母↔數字校正 算半分)
          var edits = estimateEdits(noDash, stripDash(plate));
          // v308 救援：回到 v304 穩健評分基礎 (最後一個使用者說「有改善」的版本)
          //   - 完全不呼叫 scoreTypeBonus (v305~v307 加減法造成連續惡化, 全數撤銷)
          //   - edits 扣分權重回到 v304 的 -2.5 (v307 的 -2.0 刪除)
          var finalScore = match.score - edits * 2.5 + (ocrConfidence || 0) * 0.40;
          // pipeline 加權: enhance2x=5 (放大 2x 後字元大小接近 Tesseract 最佳) / enhance3x=4 / original=3 / bw=2 / gray=0
          if (pipeline === "enhance2x") finalScore += 5;
          else if (pipeline === "enhance3x") finalScore += 4;
          else if (pipeline === "original") finalScore += 3;
          else if (pipeline === "bw") finalScore += 2;
          // 使用者目前選擇的車種加成 (car/moto)
          if (type === "car"  && rule.type === "car")  finalScore += 6;
          if (type === "moto" && rule.type === "moto") finalScore += 6;
          var key = plate + "|" + rule.key;
          if (seen[key] != null && seen[key] >= finalScore) continue;
          seen[key] = finalScore;
          results.push({
            plate: plate, score: finalScore,
            rule: rule, edits: edits,
            confidence: Math.max(0, Math.min(100, Math.round((ocrConfidence || 0) * 0.4 + Math.max(0, Math.min(100, finalScore)) * 0.6))),
            pipeline: pipeline, rawOCR: text,
          });
        }
      }
    }
    // 單純 "有格式但未匹配規則" 的 fallback 候選 (至少能讓使用者手動修)
    if (!results.length) {
      var anyFmt = formatPlate(noDash);
      if (anyFmt && anyFmt.length >= 5) {
        results.push({
          plate: anyFmt, score: 10,
          rule: null, edits: 0,
          confidence: Math.max(20, Math.min(60, Math.round(ocrConfidence || 50))),
          pipeline: pipeline, rawOCR: text,
        });
      }
    }
    return results;
  }

  function estimateEdits(aDashless, bDashless) {
    var a = String(aDashless || ""), b = String(bDashless || "");
    if (a === b) return 0;
    // 取較短者長度做逐一比對 (若長度不同則差值直接算 edit)
    var n = Math.min(a.length, b.length);
    var diff = Math.abs(a.length - b.length);
    for (var i = 0; i < n; i++) {
      if (a[i] !== b[i]) {
        // v308 救援: 回到 v304 穩定版 (只用 OCR_CORRECT_ALNUM 雙向校正算半分)
        var ca = OCR_CORRECT_ALNUM[a[i]];
        var cb = OCR_CORRECT_ALNUM[b[i]];
        if (ca === b[i] || cb === a[i] || (ca && ca === cb)) diff += 0.5;
        else diff += 1;
      }
    }
    return diff;
  }

  // 從數千筆候選中挑選最佳 (分數最高，分數相同以較少 edits 優先)
  function chooseBestPlate(candidates, preferredType) {
    if (!candidates || !candidates.length) {
      return { plate: "", confidence: 0, rule: null, score: 0, edits: 0, pipeline: "", rawOCR: "" };
    }
    candidates.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if ((a.edits || 0) !== (b.edits || 0)) return (a.edits || 0) - (b.edits || 0);
      return (b.confidence || 0) - (a.confidence || 0);
    });
    var best = candidates[0];
    // --- 關鍵: 極低信心門檻 (score < 10) 才視為失敗；v308 雙保險
    if (!best || (best.score || 0) < 10) {
      return { plate: "", confidence: 0, rule: null, score: best ? best.score : 0, edits: 0, pipeline: "", rawOCR: (best && best.rawOCR) || "" };
    }
    // 若使用者選的是 moto，但最佳解是 car 且分數差距 < 6，則退回同型的最高分
    if (preferredType && best.rule && best.rule.type !== preferredType) {
      for (var i = 1; i < candidates.length; i++) {
        var c = candidates[i];
        if (c.rule && c.rule.type === preferredType && (best.score - c.score) < 6) {
          best = c; break;
        }
      }
    }
    return {
      plate: best.plate,
      confidence: best.confidence || 0,
      rule: best.rule || null,
      score: best.score || 0,
      edits: best.edits || 0,
      pipeline: best.pipeline || "",
      rawOCR: best.rawOCR || "",
    };
  }

  // ------- 對外介面 ---------------------------------------------------------
  window.LPRCore = {
    TW_RULES: TW_RULES,
    normalizePlate: normalizePlate,
    stripDash: stripDash,
    formatPlate: formatPlate,
    matchTWFormat: matchTWFormat,
    warmup: warmup,
    recognizePlate: recognizePlate,
    preprocessWithOptions: preprocessWithOptions,
    hasActiveOptions: hasActiveOptions,
    isWarm: function () { return _warm; },
  };
})();
