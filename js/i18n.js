/* QAi 生活網 · 共用多語系模組（內建詞庫、離線可用）
 *
 * 用法：
 *   1) 頁面引入：<script src="js/i18n.js"></script>
 *   2) 於頁面腳本呼叫：I18N.add({ zh:{...}, en:{...}, ja:{...}, ko:{...} });
 *   3) HTML 標記：data-i18n="key"（純文字）／data-i18n-html="key"（含標籤）
 *                 data-i18n-ph="key"（placeholder）／data-i18n-title="key"（title）
 *   4) 放置切換鈕的容器：<div class="i18n-switch-host"></div>，再呼叫 I18N.mount(el)
 *   5) 最後呼叫 I18N.init()
 *   6) 動態文字用 I18N.t("key")，並監聽 document 的 "i18n:change" 事件重新渲染
 *
 * 語系代碼：zh / en / ja / ko；記憶於 localStorage("csp_lang")，
 * 並同步 ?lang= 於網址，讓後續連結的同網域頁面自動沿用同一語系。
 */
(function (window, document) {
  "use strict";
  var LANGS = [
    { code: "zh", label: "中", name: "繁體中文", html: "zh-Hant" },
    { code: "en", label: "EN", name: "English", html: "en" },
    { code: "ja", label: "JP", name: "日本語", html: "ja" },
    { code: "ko", label: "KR", name: "한국어", html: "ko" }
  ];
  var STORE_KEY = "csp_lang";
  var dict = { zh: {}, en: {}, ja: {}, ko: {} };
  var current = "zh";
  var mounted = [];
  var enabled = null; // 允許顯示的語系白名單（null = 不限制，顯示全部）

  function isLang(c) { for (var i = 0; i < LANGS.length; i++) { if (LANGS[i].code === c) return true; } return false; }
  function meta(c) { for (var i = 0; i < LANGS.length; i++) { if (LANGS[i].code === c) return LANGS[i]; } return LANGS[0]; }

  // 目前可顯示的語系代碼清單（未設定白名單時 = 全部）
  function enabledCodes() {
    if (enabled && enabled.length) return enabled;
    var all = []; for (var i = 0; i < LANGS.length; i++) all.push(LANGS[i].code);
    return all;
  }
  function isEnabled(c) {
    var list = enabledCodes();
    for (var i = 0; i < list.length; i++) { if (list[i] === c) return true; }
    return false;
  }

  function readSaved() {
    var v = null;
    try { v = localStorage.getItem(STORE_KEY); } catch (e) {}
    if (!isLang(v)) { try { v = new URL(location.href).searchParams.get("lang"); } catch (e) {} }
    if (isLang(v) && isEnabled(v)) return v;
    return enabledCodes()[0] || "zh";
  }

  function t(key, fallback) {
    var d = dict[current] || {};
    if (d[key] != null && d[key] !== "") return d[key];
    if (dict.zh[key] != null) return dict.zh[key];
    return (fallback != null) ? fallback : key;
  }

  function fallbackOf(el, attr, zhAttr, useHtml) {
    var fb = el.getAttribute(zhAttr);
    if (fb == null) { fb = useHtml ? el.innerHTML : el.textContent; el.setAttribute(zhAttr, fb); }
    return fb;
  }

  function apply(root) {
    root = root || document;
    var i, el, k;
    var n = root.querySelectorAll("[data-i18n]");
    for (i = 0; i < n.length; i++) { el = n[i]; k = el.getAttribute("data-i18n"); el.textContent = t(k, fallbackOf(el, "data-i18n", "data-i18n-zh", false)); }
    var h = root.querySelectorAll("[data-i18n-html]");
    for (i = 0; i < h.length; i++) { el = h[i]; k = el.getAttribute("data-i18n-html"); el.innerHTML = t(k, fallbackOf(el, "data-i18n-html", "data-i18n-html-zh", true)); }
    var p = root.querySelectorAll("[data-i18n-ph]");
    for (i = 0; i < p.length; i++) { el = p[i]; k = el.getAttribute("data-i18n-ph"); el.setAttribute("placeholder", t(k, fallbackOf(el, "data-i18n-ph", "data-i18n-ph-zh", false))); }
    var ti = root.querySelectorAll("[data-i18n-title]");
    for (i = 0; i < ti.length; i++) { el = ti[i]; k = el.getAttribute("data-i18n-title"); el.setAttribute("title", t(k, fallbackOf(el, "data-i18n-title", "data-i18n-title-zh", false))); }
  }

  function paint() {
    for (var m = 0; m < mounted.length; m++) {
      var btns = mounted[m].querySelectorAll("button[data-lang]");
      for (var i = 0; i < btns.length; i++) { btns[i].classList.toggle("on", btns[i].getAttribute("data-lang") === current); }
    }
  }

  function syncUrl(code) {
    try {
      var u = new URL(location.href);
      if (code === "zh") u.searchParams.delete("lang"); else u.searchParams.set("lang", code);
      var qs = u.searchParams.toString();
      history.replaceState(null, "", u.pathname + (qs ? "?" + qs : "") + u.hash);
    } catch (e) {}
  }

  function setLang(code, silent) {
    if (!isLang(code)) code = "zh";
    current = code;
    try { localStorage.setItem(STORE_KEY, code); } catch (e) {}
    try { document.documentElement.setAttribute("lang", meta(code).html); } catch (e) {}
    syncUrl(code);
    apply(document);
    paint();
    if (!silent) { try { document.dispatchEvent(new CustomEvent("i18n:change", { detail: { lang: code } })); } catch (e) {} }
  }

  function buildButtons(wrap) {
    wrap.innerHTML = "";
    var list = enabledCodes();
    for (var i = 0; i < list.length; i++) {
      (function (L) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "i18n-btn";
        b.setAttribute("data-lang", L.code);
        b.textContent = L.label;
        b.title = L.name;
        b.addEventListener("click", function (e) { e.stopPropagation(); setLang(L.code); });
        wrap.appendChild(b);
      })(meta(list[i]));
    }
  }

  function mount(host) {
    if (!host) return null;
    var wrap = document.createElement("div");
    wrap.className = "i18n-switch";
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", "Language / 語言");
    buildButtons(wrap);
    host.appendChild(wrap);
    mounted.push(wrap);
    paint();
    return wrap;
  }

  // 設定允許顯示的語系白名單（不傳或空陣列 = 顯示全部）；會即時重建已掛載的切換鈕
  function setEnabled(codes) {
    var list = [];
    if (codes && codes.length) {
      for (var i = 0; i < codes.length; i++) { var c = codes[i]; if (isLang(c) && list.indexOf(c) < 0) list.push(c); }
    }
    enabled = list.length ? list : null;
    for (var m = 0; m < mounted.length; m++) buildButtons(mounted[m]);
    if (!isEnabled(current)) setLang(enabledCodes()[0] || "zh");
    else paint();
  }

  function injectStyle() {
    if (document.getElementById("i18nStyle")) return;
    var s = document.createElement("style");
    s.id = "i18nStyle";
    s.textContent =
      ".i18n-switch{position:absolute;right:2%;bottom:2%;display:flex;gap:8px;z-index:30}" +
      ".i18n-btn{width:40px;height:40px;padding:0;border:0;border-radius:10px;cursor:pointer;font-family:inherit;" +
        "font-weight:900;font-size:15px;line-height:1;display:grid;place-items:center;background:#8b93a3;color:#fff;" +
        "opacity:.92;transition:.16s;-webkit-tap-highlight-color:transparent}" +
      ".i18n-btn:hover{opacity:1}" +
      ".i18n-btn.on{background:linear-gradient(180deg,#e34336,#c81910);opacity:1;box-shadow:0 6px 16px rgba(200,25,16,.35)}";
    document.head.appendChild(s);
  }

  window.I18N = {
    LANGS: LANGS,
    add: function (obj) {
      if (!obj) return;
      for (var k in obj) { if (dict[k]) { for (var kk in obj[k]) dict[k][kk] = obj[k][kk]; } }
    },
    t: t,
    lang: function () { return current; },
    setLang: setLang,
    apply: apply,
    mount: mount,
    setEnabled: setEnabled,
    init: function () { injectStyle(); current = readSaved(); apply(document); paint(); }
  };
})(window, document);
