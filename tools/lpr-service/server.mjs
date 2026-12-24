#!/usr/bin/env node
/*!
 * server.mjs — 西北會議系統「在地車牌辨識服務」(Local LPR Service)
 *
 * 自架、不上雲：以 fast-plate-ocr 的車牌專用 ONNX 模型（CCT-S v2 global，
 * 訓練於 65+ 國車牌、22 萬+ 樣本）辨識車牌影像，僅在本機／區網提供 HTTP API，
 * 車牌影像不會離開你的網路。
 *
 * 相較於通用 OCR（Tesseract／PaddleOCR），本模型專為車牌文字訓練，
 * 對台灣的英數車牌（ABC-1234、AB-1234、1234-AB 等）辨識度顯著較高。
 *
 * 啟動：node server.mjs（或雙擊 start-lpr.bat）
 *
 * 環境變數（皆為選填）：
 *   LPR_PORT       服務埠，預設 8099
 *   LPR_HOST       綁定位址，預設 0.0.0.0（供區網其他裝置呼叫；僅本機用可設 127.0.0.1）
 *   LPR_MODEL      ONNX 模型檔路徑，預設 cct_s_v2_global.onnx（與本程式同目錄）
 *
 * API：
 *   GET  /health                -> { ok, ready, model, engine }
 *   POST /recognize { image, options? } -> { ok, engine, text, confidence, variant, plates }
 *        image：JPEG/PNG 的 data URL（data:image/...;base64,...）或純 base64 字串
 *        options：辨識調校參數（可省略）
 *          { grayscale:bool, contrast:number, invert:bool, binarize:bool, threshold:number }
 *          提供時以「整張影像套用調校」為主結果，確保與 /preview 完全一致；
 *          未提供時採自動裁切 + 多重前處理變體自動取最佳。
 *   POST /preview { image, options? } -> { ok, width, height, image }
 *        回傳「送入 AI 之影像」前處理後的 128x64 PNG data URL（供介面預覽）。
 *
 * 柵門／繼電器控制（選填，需 serialport 套件與 LCUS 2 路 USB 繼電器）：
 *   GET  /gate/status            -> { ok, installed, connected, open, config }
 *   GET  /gate/ports             -> { ok, ports:[{ path, manufacturer, ... }] }
 *   POST /gate/config { port, baud, chGate, chLight, pulseMs } -> { ok, ...status }
 *   POST /gate/open              -> 送一次開門脈衝（導通 pulseMs 後放開），並點亮綠燈
 *   POST /gate/close             -> 放開柵門繼電器，燈號切回紅燈
 *   POST /gate/test { channel, on } -> 手動測試單一繼電器通道
 */
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import ort from "onnxruntime-node";
import { createCanvas, loadImage } from "@napi-rs/canvas";

// ------- 模型設定（對應 fast-plate-ocr cct-s-v2-global-model） -------------
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODEL_PATH = process.env.LPR_MODEL || path.join(__dirname, "cct_s_v2_global.onnx");
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_";
const PAD_CHAR = "_";
const IMG_W = 128;
const IMG_H = 64;

const PORT = parseInt(process.env.LPR_PORT || "8099", 10);
const HOST = process.env.LPR_HOST || "0.0.0.0";
const DEBUG = process.env.LPR_DEBUG === "1";
const DEBUG_DIR = path.join(__dirname, "debug");
if (DEBUG) { try { fs.mkdirSync(DEBUG_DIR, { recursive: true }); } catch (_e) {} }

var session = null;   // ONNX InferenceSession（初始化後重複使用）
var ready = false;
var initErr = "";

// 單一佇列：ONNX Runtime 推論建議逐一處理，避免競態
var queue = Promise.resolve();
function enqueue(task) {
  var run = queue.then(task, task);
  queue = run.then(function () {}, function () {});
  return run;
}

// ------- 影像解碼 ----------------------------------------------------------
// 接受 data URL（data:image/jpeg;base64,...）或純 base64 字串，回傳 ArrayBuffer
function decodeImage(input) {
  var s = String(input || "");
  var i = s.indexOf("base64,");
  if (i >= 0) s = s.slice(i + 7);
  s = s.replace(/\s+/g, "");
  if (!s) return null;
  var buf = Buffer.from(s, "base64");
  if (!buf || buf.length < 32) return null;
  return buf;
}

// ------- 車牌辨識 ----------------------------------------------------------

// 將畫布的 RGBA 像素轉成模型輸入 uint8 [1, H, W, 3]（RGB）
function canvasToInput(imgData) {
  var data = new Uint8Array(1 * IMG_H * IMG_W * 3);
  var p = 0;
  for (var y = 0; y < IMG_H; y++) {
    for (var x = 0; x < IMG_W; x++) {
      var i = (y * IMG_W + x) * 4;
      data[p++] = imgData.data[i];
      data[p++] = imgData.data[i + 1];
      data[p++] = imgData.data[i + 2];
    }
  }
  return data;
}

// 對畫布做灰度化（回傳新的 ImageData）
function toGrayscale(imgData) {
  var out = new Uint8ClampedArray(imgData.data.length);
  for (var i = 0; i < imgData.data.length; i += 4) {
    var g = Math.round(0.299 * imgData.data[i] + 0.587 * imgData.data[i + 1] + 0.114 * imgData.data[i + 2]);
    out[i] = out[i + 1] = out[i + 2] = g;
    out[i + 3] = 255;
  }
  return { data: out, width: imgData.width, height: imgData.height };
}

// 對畫布做對比度增強（回傳新的 ImageData）
function enhanceContrast(imgData, factor) {
  var out = new Uint8ClampedArray(imgData.data.length);
  var f = factor || 1.5;
  for (var i = 0; i < imgData.data.length; i += 4) {
    for (var c = 0; c < 3; c++) {
      var v = imgData.data[i + c];
      v = Math.round((v - 128) * f + 128);
      out[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    out[i + 3] = 255;
  }
  return { data: out, width: imgData.width, height: imgData.height };
}

// 對畫布做反色（黑底白字 ↔ 白底黑字）
function invert(imgData) {
  var out = new Uint8ClampedArray(imgData.data.length);
  for (var i = 0; i < imgData.data.length; i += 4) {
    out[i] = 255 - imgData.data[i];
    out[i + 1] = 255 - imgData.data[i + 1];
    out[i + 2] = 255 - imgData.data[i + 2];
    out[i + 3] = 255;
  }
  return { data: out, width: imgData.width, height: imgData.height };
}

function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

// 是否帶有實際生效的調校參數
function hasActiveOptions(o) {
  if (!o || typeof o !== "object") return false;
  return !!(o.grayscale || o.binarize || o.invert ||
    (typeof o.contrast === "number" && o.contrast !== 1));
}

// 依「辨識調校」參數對 ImageData 做前處理（順序：灰階 → 對比 → 反色 → 二值化）
// 參數：{ grayscale:bool, contrast:number(1=不變), invert:bool, binarize:bool, threshold:number }
function applyOptions(imgData, opts) {
  opts = opts || {};
  var contrast = typeof opts.contrast === "number" ? opts.contrast : 1;
  var threshold = typeof opts.threshold === "number" ? opts.threshold : 60;
  var needGray = !!(opts.grayscale || opts.binarize);
  var src = imgData.data;
  var out = new Uint8ClampedArray(src.length);
  for (var i = 0; i < src.length; i += 4) {
    var r = src[i], g = src[i + 1], b = src[i + 2];
    if (needGray) { var gy = Math.round(0.299 * r + 0.587 * g + 0.114 * b); r = g = b = gy; }
    if (contrast !== 1) {
      r = clamp255(Math.round((r - 128) * contrast + 128));
      g = clamp255(Math.round((g - 128) * contrast + 128));
      b = clamp255(Math.round((b - 128) * contrast + 128));
    }
    if (opts.invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
    if (opts.binarize) {
      var y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      var v = y <= threshold ? 0 : 255; // 暗於閥值→黑(文字)、其餘→白(背景)
      r = g = b = v;
    }
    out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 255;
  }
  return { data: out, width: imgData.width, height: imgData.height };
}

// 將整張輸入影像縮放成模型輸入尺寸（128x64）並取出像素
function drawFull(img) {
  var c = createCanvas(IMG_W, IMG_H);
  var ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, IMG_W, IMG_H);
  return ctx.getImageData(0, 0, IMG_W, IMG_H);
}

// 是否為「看起來像車牌」的結果（4~8 字元且含數字）
function validPlate(text) {
  return typeof text === "string" && text.length >= 4 && text.length <= 8 && /[0-9]/.test(text);
}

// 將 ImageData 轉成模型輸入並執行推理，回傳 { text, confidence }
async function runInference(imgData, variantName) {
  var input = new ort.Tensor("uint8", canvasToInput(imgData), [1, IMG_H, IMG_W, 3]);
  var results = await session.run({ input: input });
  var plateOut = results.plate.data;
  var plateText = "";
  var confs = [];
  for (var slot = 0; slot < 10; slot++) {
    var maxIdx = 0, maxVal = -Infinity;
    for (var c = 0; c < 37; c++) {
      var v = plateOut[slot * 37 + c];
      if (v > maxVal) { maxVal = v; maxIdx = c; }
    }
    plateText += ALPHABET[maxIdx];
    confs.push(maxVal);
  }
  var clean = plateText.replace(new RegExp(PAD_CHAR + "+$"), "");
  var realConfs = confs.slice(0, clean.length);
  var avgConf = realConfs.length
    ? Math.round((realConfs.reduce(function (a, b) { return a + b; }, 0) / realConfs.length) * 100)
    : 0;
  return { text: clean, confidence: avgConf, variant: variantName };
}

// 由原圖產生多個裁切區域（2:1 長寬比），涵蓋中心、左右、上下等位置
// 用於輸入是整張畫面時，自動找出車牌所在區域
function generateCrops(imgW, imgH) {
  var crops = [];
  // 完整畫面（縮放到 128x64）
  crops.push({ name: "full", x: 0, y: 0, w: imgW, h: imgH });
  // 若圖片寬高比接近 2:1（模型預期），視為緊密裁切，不再多切
  var ratio = imgW / imgH;
  if (ratio >= 1.5 && ratio <= 3.0 && imgW <= 320) return crops;
  // 多種裁切尺寸（相對於畫面寬度）
  var scales = [0.35, 0.5, 0.7];
  for (var si = 0; si < scales.length; si++) {
    var cw = Math.round(imgW * scales[si]);
    var ch = Math.round(cw / 2); // 2:1 長寬比
    if (ch > imgH) { ch = imgH; cw = Math.round(ch * 2); }
    if (cw > imgW) cw = imgW;
    // 水平位置：左、中、右
    var xs = [0, Math.round((imgW - cw) / 2), imgW - cw];
    // 垂直位置：上、中、下
    var ys = [0, Math.round((imgH - ch) / 2), imgH - ch];
    for (var yi = 0; yi < ys.length; yi++) {
      for (var xi = 0; xi < xs.length; xi++) {
        // 跳過重複的中心裁切（不同 scale 都會有中心）
        if (xi === 1 && yi === 1 && si > 0) continue;
        crops.push({
          name: "crop_" + scales[si] + "_" + xi + "_" + yi,
          x: Math.max(0, xs[xi]), y: Math.max(0, ys[yi]),
          w: cw, h: ch,
        });
      }
    }
  }
  return crops;
}

// 產生最佳裁切區域的像素資料（緊密裁切只有 full；整張畫面時自動多切並挑最佳）
// 回傳 { name, data }
async function detectBestCrop(img, imgW, imgH) {
  var crops = generateCrops(imgW, imgH);
  // 評分：優先字元數（6~8 字優於 4~5 字），再比信心度，避免選到部分車牌
  var best = null;
  var bestScore = -1;
  for (var ci = 0; ci < crops.length; ci++) {
    var crop = crops[ci];
    var cCanvas = createCanvas(IMG_W, IMG_H);
    var cCtx = cCanvas.getContext("2d");
    cCtx.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, IMG_W, IMG_H);
    var cData = cCtx.getImageData(0, 0, IMG_W, IMG_H);
    try {
      var cr = await runInference(cData, crop.name + "/original");
      if (validPlate(cr.text)) {
        var score = cr.text.length * 15 + cr.confidence;
        if (score > bestScore) { bestScore = score; best = { name: crop.name, data: cData }; }
      }
    } catch (_e) {}
  }
  if (best) return best;
  // 沒找到有效結果：退回第一個裁切（通常是 full）
  var c0 = crops[0];
  var c0Canvas = createCanvas(IMG_W, IMG_H);
  var c0Ctx = c0Canvas.getContext("2d");
  c0Ctx.drawImage(img, c0.x, c0.y, c0.w, c0.h, 0, 0, IMG_W, IMG_H);
  return { name: c0.name, data: c0Ctx.getImageData(0, 0, IMG_W, IMG_H) };
}

// 將 {data,width,height} 正規化為真正可 putImageData 的 ImageData 物件
function normalizeImageData(imgData) {
  if (imgData && typeof imgData.width === "number" && imgData.data) {
    var ctx = createCanvas(imgData.width, imgData.height).getContext("2d");
    var id = ctx.createImageData(imgData.width, imgData.height);
    id.data.set(imgData.data);
    return id;
  }
  return imgData;
}

// 將 ImageData 存成 PNG 緩衝（供預覽）
function imageDataToPng(imgData) {
  var id = normalizeImageData(imgData);
  var c = createCanvas(id.width, id.height);
  c.getContext("2d").putImageData(id, 0, 0);
  return c.toBuffer("image/png");
}

// 更新 last_input.png（除錯用）
function saveLastInput(imgData) {
  try {
    fs.writeFileSync(path.join(__dirname, "last_input.png"), imageDataToPng(imgData));
  } catch (_e) {}
}

// 輸入：JPEG/PNG 緩衝；options：辨識調校參數（可省略）
// 輸出：{ text, confidence, variant, plates: [{text, confidence}] }
async function recognizeImage(imageInput, options) {
  var buf = decodeImage(imageInput);
  if (!buf) {
    var e = new Error("影像資料無效或為空");
    e.statusCode = 400;
    throw e;
  }
  var img = await loadImage(buf);
  var imgW = img.width || IMG_W;
  var imgH = img.height || IMG_H;

  // 有調校參數時：以整張（已裁切）影像套用調校後作為主要結果，確保與「預覽」完全一致
  if (hasActiveOptions(options)) {
    var procData = applyOptions(drawFull(img), options);
    try {
      var pr = await runInference(procData, "custom");
      if (validPlate(pr.text)) {
        saveLastInput(procData);
        return {
          text: pr.text,
          confidence: pr.confidence,
          variant: pr.variant,
          plates: [{ text: pr.text, confidence: pr.confidence }],
        };
      }
    } catch (_e) { /* 調校結果不佳時，續用下方多變體流程 */ }
  }

  // 一般流程：自動裁切 + 多重前處理變體，取信心度最高者
  var bestCrop = await detectBestCrop(img, imgW, imgH);
  var baseData = bestCrop.data;
  saveLastInput(baseData);

  var debugId = Date.now() + "_" + Math.floor(Math.random() * 1000);
  if (DEBUG) {
    try { fs.writeFileSync(path.join(DEBUG_DIR, debugId + "_0_original.png"), imageDataToPng(baseData)); } catch (_e) {}
  }

  var variants = [
    { name: "original", data: baseData },
    { name: "grayscale", data: toGrayscale(baseData) },
    { name: "contrast_x1.5", data: enhanceContrast(baseData, 1.5) },
    { name: "contrast_x2.0", data: enhanceContrast(baseData, 2.0) },
    { name: "invert", data: invert(baseData) },
  ];

  var best = null;
  for (var vi = 0; vi < variants.length; vi++) {
    var v = variants[vi];
    try {
      var r = await runInference(v.data, bestCrop.name + "/" + v.name);
      if (DEBUG) {
        try { fs.writeFileSync(path.join(DEBUG_DIR, debugId + "_" + (vi + 1) + "_" + v.name + "_" + r.text + ".png"), imageDataToPng(v.data)); } catch (_e) {}
      }
      if (validPlate(r.text)) { if (!best || r.confidence > best.confidence) best = r; }
    } catch (_e) { /* 變體失敗時略過 */ }
  }

  // 若所有變體都被過濾，退回信心度最高者
  if (!best) {
    for (var vi2 = 0; vi2 < variants.length; vi2++) {
      try {
        var r2 = await runInference(variants[vi2].data, variants[vi2].name);
        if (!best || r2.confidence > best.confidence) best = r2;
      } catch (_e) {}
    }
  }

  if (!best) best = { text: "", confidence: 0, variant: "none" };

  return {
    text: best.text,
    confidence: best.confidence,
    variant: best.variant,
    plates: [{ text: best.text, confidence: best.confidence }],
  };
}

// 產生「送入 AI 之影像」預覽（套用調校後的前處理結果，不含裁切偵測，確保與調校流程一致）
async function previewImage(imageInput, options) {
  var buf = decodeImage(imageInput);
  if (!buf) {
    var e = new Error("影像資料無效或為空");
    e.statusCode = 400;
    throw e;
  }
  var img = await loadImage(buf);
  var full = drawFull(img);
  var proc = hasActiveOptions(options) ? applyOptions(full, options) : full;
  return imageDataToPng(proc);
}

// ------- HTTP 工具 ---------------------------------------------------------
function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
}
function sendJson(res, code, obj) {
  var body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}
function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    var chunks = [];
    var size = 0;
    req.on("data", function (c) {
      size += c.length;
      if (size > limit) { reject(new Error("請求內容過大")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", function () { resolve(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", reject);
  });
}

// ------- 柵門／繼電器控制（LCUS 2 路 USB 繼電器）----------------------------
// 本服務可同時獨佔一個序列埠，依前端請求送 LCUS 指令控制 2 路繼電器：
//   CH1（預設）＝柵門「開門」乾接點（送一次脈衝後放開）
//   CH2（預設）＝綠／紅指示燈（開啟＝綠、關閉＝紅），建議搭配繼電器的切換接點
// 序列埠與通道設定可於執行期以 POST /gate/config 指定，並存於 gate-config.json。
// serialport 為選用套件：未安裝時本服務仍可正常提供車牌辨識，只停用柵門控制。
const GATE_CONFIG_PATH = path.join(__dirname, "gate-config.json");

let SerialPort = null;
let gateSerialError = "";
try {
  const serialMod = await import("serialport");
  SerialPort = serialMod.SerialPort || (serialMod.default && serialMod.default.SerialPort) || null;
  if (!SerialPort) throw new Error("serialport 模組載入異常");
} catch (e) {
  gateSerialError = (e && e.message) || String(e);
  SerialPort = null;
}

var gateCfg = {
  port: process.env.GATE_PORT || "",                          // 例："COM5"，空字串＝未設定
  baud: parseInt(process.env.GATE_BAUD || "9600", 10),        // LCUS 模組一般為 9600
  chGate: parseInt(process.env.GATE_CH_GATE || "1", 10),      // 柵門開門繼電器通道（1 或 2）
  chLight: parseInt(process.env.GATE_CH_LIGHT || "2", 10),    // 指示燈繼電器通道（1 或 2）
  pulseMs: parseInt(process.env.GATE_PULSE_MS || "800", 10),  // 開門脈衝長度（毫秒）
};
try {
  var savedGateCfg = JSON.parse(fs.readFileSync(GATE_CONFIG_PATH, "utf8"));
  if (savedGateCfg && typeof savedGateCfg === "object") {
    Object.keys(gateCfg).forEach(function (k) {
      if (savedGateCfg[k] !== undefined && savedGateCfg[k] !== "") gateCfg[k] = savedGateCfg[k];
    });
  }
} catch (_e) { /* 尚無設定檔：使用預設值 */ }

function saveGateConfig() {
  try { fs.writeFileSync(GATE_CONFIG_PATH, JSON.stringify(gateCfg, null, 2)); } catch (_e) {}
}

var gatePort = null;         // SerialPort 實例
var gateOpenFlag = false;    // 目前邏輯上的開門狀態
var gatePulseTimer = null;   // 開門脈衝計時器

// LCUS 常見指令格式：A0 <通道> <狀態> <檢查碼>，檢查碼＝前三 byte 相加（取低位）
function lcusFrame(channel, on) {
  var ch = (channel === 2) ? 0x02 : 0x01;
  var st = on ? 0x01 : 0x00;
  var chk = (0xA0 + ch + st) & 0xFF;
  return Buffer.from([0xA0, ch, st, chk]);
}

// 取得（必要時開啟）序列埠連線
function gateEnsurePort() {
  if (!SerialPort) throw new Error("序列埠模組 serialport 尚未安裝（請於 tools\\lpr-service 執行 npm install）");
  if (!gateCfg.port) throw new Error("尚未設定 COM 埠（請於「設備 → 硬體連線」選擇埠後儲存）");
  if (gatePort && gatePort.isOpen) return Promise.resolve(gatePort);
  return new Promise(function (resolve, reject) {
    var p = new SerialPort({ path: gateCfg.port, baudRate: gateCfg.baud, autoOpen: false });
    p.open(function (err) {
      if (err) { reject(err); return; }
      gatePort = p;
      p.on("error", function () { try { p.close(function () {}); } catch (_e) {} gatePort = null; });
      p.on("close", function () { if (gatePort === p) gatePort = null; });
      resolve(p);
    });
  });
}

// 送出位元組（永遠回傳 Promise，避免同步例外中斷請求）
function gateWrite(frames) {
  return Promise.resolve()
    .then(gateEnsurePort)
    .then(function (p) {
      return new Promise(function (resolve, reject) {
        p.write(Buffer.concat(frames), function (err) {
          if (err) { reject(err); return; }
          p.drain(function () { resolve(true); });
        });
      });
    });
}

// 開門：柵門通道送脈衝（導通 pulseMs 後自動放開），燈號通道點亮綠燈
function gateOpen() {
  return gateWrite([lcusFrame(gateCfg.chGate, true), lcusFrame(gateCfg.chLight, true)]).then(function () {
    gateOpenFlag = true;
    if (gatePulseTimer) clearTimeout(gatePulseTimer);
    gatePulseTimer = setTimeout(function () {
      gatePulseTimer = null;
      gateWrite([lcusFrame(gateCfg.chGate, false)]).catch(function () {});
    }, Math.max(100, gateCfg.pulseMs));
    return { action: "open", pulseMs: Math.max(100, gateCfg.pulseMs) };
  });
}

// 關門：燈號通道切回紅燈，並確保柵門通道放開
function gateClose() {
  if (gatePulseTimer) { clearTimeout(gatePulseTimer); gatePulseTimer = null; }
  return gateWrite([lcusFrame(gateCfg.chGate, false), lcusFrame(gateCfg.chLight, false)]).then(function () {
    gateOpenFlag = false;
    return { action: "close" };
  });
}

function gateStatus() {
  return {
    ok: true,
    installed: !!SerialPort,
    installError: gateSerialError,
    connected: !!(gatePort && gatePort.isOpen),
    open: gateOpenFlag,
    config: {
      port: gateCfg.port,
      baud: gateCfg.baud,
      chGate: gateCfg.chGate,
      chLight: gateCfg.chLight,
      pulseMs: gateCfg.pulseMs,
    },
  };
}

function gateListPorts() {
  if (!SerialPort) return Promise.reject(new Error("序列埠模組 serialport 尚未安裝（請於 tools\\lpr-service 執行 npm install）"));
  return SerialPort.list().then(function (list) {
    return (list || []).map(function (p) {
      return {
        path: p.path || "",
        manufacturer: p.manufacturer || "",
        serialNumber: p.serialNumber || "",
        friendlyName: p.friendlyName || "",
      };
    });
  });
}

// ------- HTTP 服務 ---------------------------------------------------------
var server = http.createServer(function (req, res) {
  setCors(res);
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  var url = String(req.url || "").split("?")[0];

  if (req.method === "GET" && (url === "/" || url === "/health")) {
    sendJson(res, 200, {
      ok: true,
      ready: ready,
      model: path.basename(MODEL_PATH),
      engine: "fast-plate-ocr/cct-s-v2-global",
      initError: initErr,
    });
    return;
  }

  // 除錯：回傳最近一次送進模型的輸入影像（縮放後 128x64）
  if (req.method === "GET" && url === "/last-input") {
    try {
      var buf = fs.readFileSync(path.join(__dirname, "last_input.png"));
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(buf);
    } catch (_e) {
      sendJson(res, 404, { ok: false, error: "尚無輸入影像" });
    }
    return;
  }

  if (req.method === "POST" && url === "/recognize") {
    if (!ready) {
      sendJson(res, 503, { ok: false, error: "模型尚未就緒，請稍候再試" + (initErr ? "（" + initErr + "）" : "") });
      return;
    }
    readBody(req, 20 * 1024 * 1024).then(function (body) {
      var payload = {};
      try { payload = JSON.parse(body || "{}"); } catch (_e) { payload = null; }
      if (!payload || typeof payload !== "object") {
        sendJson(res, 400, { ok: false, error: "請求格式須為 JSON" });
        return;
      }
      var img = payload.image || payload.dataUrl || payload.data || "";
      if (!img) {
        sendJson(res, 400, { ok: false, error: "缺少 image 欄位" });
        return;
      }
      var options = payload.options || null;
      return enqueue(function () { return recognizeImage(img, options); }).then(function (r) {
        sendJson(res, 200, {
          ok: true,
          engine: "fast-plate-ocr/cct-s-v2-global",
          text: r.text,
          confidence: r.confidence,
          variant: r.variant,
          plates: r.plates,
        });
      }, function (err) {
        sendJson(res, err.statusCode || 500, { ok: false, error: (err && err.message) || "辨識失敗" });
      });
    }, function (err) {
      sendJson(res, 413, { ok: false, error: (err && err.message) || "讀取請求失敗" });
    });
    return;
  }

  // 產生「送入 AI 之影像」預覽（依調校參數前處理後的 128x64 影像）
  if (req.method === "POST" && url === "/preview") {
    if (!ready) {
      sendJson(res, 503, { ok: false, error: "模型尚未就緒，請稍候再試" + (initErr ? "（" + initErr + "）" : "") });
      return;
    }
    readBody(req, 20 * 1024 * 1024).then(function (body) {
      var payload = {};
      try { payload = JSON.parse(body || "{}"); } catch (_e) { payload = null; }
      if (!payload || typeof payload !== "object") {
        sendJson(res, 400, { ok: false, error: "請求格式須為 JSON" });
        return;
      }
      var img = payload.image || payload.dataUrl || payload.data || "";
      if (!img) {
        sendJson(res, 400, { ok: false, error: "缺少 image 欄位" });
        return;
      }
      return enqueue(function () { return previewImage(img, payload.options || null); }).then(function (pngBuf) {
        sendJson(res, 200, {
          ok: true,
          width: IMG_W,
          height: IMG_H,
          image: "data:image/png;base64," + pngBuf.toString("base64"),
        });
      }, function (err) {
        sendJson(res, err.statusCode || 500, { ok: false, error: (err && err.message) || "預覽失敗" });
      });
    }, function (err) {
      sendJson(res, 413, { ok: false, error: (err && err.message) || "讀取請求失敗" });
    });
    return;
  }

  // ---- 柵門／繼電器控制（LCUS 2 路 USB 繼電器）----
  if (req.method === "GET" && url === "/gate/status") {
    sendJson(res, 200, gateStatus());
    return;
  }

  if (req.method === "GET" && url === "/gate/ports") {
    gateListPorts().then(function (ports) {
      sendJson(res, 200, { ok: true, ports: ports });
    }, function (err) {
      sendJson(res, 500, { ok: false, error: (err && err.message) || "無法列舉序列埠" });
    });
    return;
  }

  if (req.method === "POST" && url === "/gate/config") {
    readBody(req, 64 * 1024).then(function (body) {
      var p = {};
      try { p = JSON.parse(body || "{}"); } catch (_e) { p = {}; }
      if (!p || typeof p !== "object") p = {};
      if (typeof p.port === "string") gateCfg.port = p.port.trim();
      if (p.baud) gateCfg.baud = parseInt(p.baud, 10) || 9600;
      if (p.chGate) gateCfg.chGate = (parseInt(p.chGate, 10) === 2) ? 2 : 1;
      if (p.chLight) gateCfg.chLight = (parseInt(p.chLight, 10) === 2) ? 2 : 1;
      if (p.pulseMs) gateCfg.pulseMs = Math.max(100, Math.min(10000, parseInt(p.pulseMs, 10) || 800));
      saveGateConfig();
      // 設定變更：關閉既有連線，讓下次以新設定重連
      if (gatePort && gatePort.isOpen) { try { gatePort.close(function () {}); } catch (_e) {} gatePort = null; }
      sendJson(res, 200, gateStatus());
    }, function (err) {
      sendJson(res, 413, { ok: false, error: (err && err.message) || "讀取請求失敗" });
    });
    return;
  }

  if (req.method === "POST" && (url === "/gate/open" || url === "/gate/close")) {
    var gateAction = (url === "/gate/open") ? gateOpen : gateClose;
    gateAction().then(function (info) {
      sendJson(res, 200, Object.assign({ ok: true }, info, gateStatus()));
    }, function (err) {
      sendJson(res, 500, { ok: false, error: (err && err.message) || "柵門控制失敗" });
    });
    return;
  }

  if (req.method === "POST" && url === "/gate/test") {
    readBody(req, 64 * 1024).then(function (body) {
      var p = {};
      try { p = JSON.parse(body || "{}"); } catch (_e) { p = {}; }
      if (!p || typeof p !== "object") p = {};
      var ch = (parseInt(p.channel, 10) === 2) ? 2 : 1;
      var on = !!p.on;
      return gateWrite([lcusFrame(ch, on)]).then(function () {
        sendJson(res, 200, Object.assign({ ok: true, channel: ch, on: on }, gateStatus()));
      });
    }).catch(function (err) {
      sendJson(res, 500, { ok: false, error: (err && err.message) || "測試失敗" });
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not Found" });
});

// ------- 啟動 --------------------------------------------------------------
function lanUrls() {
  var out = [];
  var ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach(function (name) {
    (ifaces[name] || []).forEach(function (ni) {
      if (ni && ni.family === "IPv4" && !ni.internal) out.push("http://" + ni.address + ":" + PORT);
    });
  });
  return out;
}

async function main() {
  console.log("============================================");
  console.log(" 西北會議系統 · 在地車牌辨識服務 (LPR Service)");
  console.log(" 自架、不上雲；僅在本機／區網提供辨識 API");
  console.log(" 引擎：fast-plate-ocr（車牌專用 ONNX 模型）");
  console.log("============================================");
  console.log("模型：" + path.basename(MODEL_PATH));
  try {
    session = await ort.InferenceSession.create(MODEL_PATH, {
      executionProviders: ["cpu"],
    });
    ready = true;
    console.log("[就緒] 車牌辨識模型載入完成。");
  } catch (err) {
    initErr = (err && err.message) || String(err);
    console.error("[錯誤] 模型初始化失敗：" + initErr);
    console.error("       請確認模型檔存在：" + MODEL_PATH);
  }

  server.listen(PORT, HOST, function () {
    console.log("");
    console.log("服務已啟動，請在「車道辨識 → 車道設定」的");
    console.log("「在地 LPR 辨識服務位址」填入下列其中一個位址（按「測試連線」確認）：");
    console.log("  本機：  http://127.0.0.1:" + PORT);
    lanUrls().forEach(function (u) { console.log("  區網：  " + u); });
    console.log("  健康檢查： http://127.0.0.1:" + PORT + "/health");
    console.log("");
    // 柵門／繼電器控制狀態
    if (!SerialPort) {
      console.log("[柵門] 未啟用：序列埠模組 serialport 尚未安裝。");
      console.log("       如需控制 LCUS 繼電器，請於本資料夾執行：npm install");
    } else if (!gateCfg.port) {
      console.log("[柵門] 已可控制，但尚未設定 COM 埠（可於「設備 → 硬體連線」設定）。");
    } else {
      console.log("[柵門] 已設定序列埠：" + gateCfg.port + "（" + gateCfg.baud + " bps）");
      console.log("       CH" + gateCfg.chGate + "＝柵門開門脈衝（" + gateCfg.pulseMs + " ms）、CH" + gateCfg.chLight + "＝燈號");
    }
    console.log("");
    console.log("關閉此視窗即停止服務。");
  });
}

main();
