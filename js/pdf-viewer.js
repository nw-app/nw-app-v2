(function () {
  'use strict';

  const titleEl = document.getElementById('viewerTitle');
  const statusEl = document.getElementById('viewerStatus');
  const pagesEl = document.getElementById('pdfPages');
  const btnShare = document.getElementById('btnSharePdf');
  const btnDownload = document.getElementById('btnDownloadPdf');
  const btnClose = document.getElementById('btnClosePdfViewer');
  const btnPrint = document.getElementById('btnPrintPdf');
  let sourceUrl = './';
  let currentBlobUrl = '';
  let currentFilename = '附件.pdf';
  let currentShareUrl = '';

  function isLineBrowser() {
    const ua = String(navigator.userAgent || '').toLowerCase();
    return ua.includes('line/') || ua.includes(' line ');
  }

  function isEmbeddedRestrictedBrowser() {
    const ua = String(navigator.userAgent || '').toLowerCase();
    if (isLineBrowser()) return true;
    if (ua.includes('fban') || ua.includes('fbav')) return true;
    if (ua.includes('instagram')) return true;
    if (ua.includes('micromessenger') || ua.includes('wechat')) return true;
    return false;
  }

  function setStatus(text, isError) {
    if (!statusEl) return;
    statusEl.textContent = String(text || '').trim();
    statusEl.classList.toggle('error', !!isError);
  }

  const PDF_DB_NAME = 'nw_pdf_viewer';
  const PDF_DB_STORE = 'payloads';
  const PDF_DB_VERSION = 1;
  /* 啟動器以 window.name 隨導覽帶過來的內容（同一分頁記憶體通道） */
  const NAME_PREFIX = 'NW_PDF::';

  function openPdfDb() {
    return new Promise((resolve, reject) => {
      let req;
      try {
        req = indexedDB.open(PDF_DB_NAME, PDF_DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PDF_DB_STORE)) db.createObjectStore(PDF_DB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function idbGet(key) {
    return openPdfDb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_DB_STORE, 'readonly');
      const rq = tx.objectStore(PDF_DB_STORE).get(key);
      rq.onsuccess = () => { const v = rq.result; db.close(); resolve(v == null ? null : v); };
      rq.onerror = () => { db.close(); reject(rq.error); };
    }));
  }

  function idbDel(key) {
    return openPdfDb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(PDF_DB_STORE, 'readwrite');
      tx.objectStore(PDF_DB_STORE).delete(key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    }));
  }

  function getQueryKey() {
    try {
      return String(new URLSearchParams(location.search).get('key') || '').trim();
    } catch {
      return '';
    }
  }

  /* 讀取啟動器以 window.name 帶過來的內容。
     key 相同時必定採用；若查詢字串因伺服器重寫（例如 clean-URL 301）而遺失 key，
     仍以同一分頁記憶體中的內容為準，避免誤判為「找不到資料」。 */
  function readCarried(key) {
    let raw = '';
    try { raw = String(window.name || ''); } catch { return null; }
    if (!raw || raw.indexOf(NAME_PREFIX) !== 0) return null;
    let obj = null;
    try { obj = JSON.parse(raw.slice(NAME_PREFIX.length)); } catch { return null; }
    if (!obj || typeof obj !== 'object' || !obj.dataUrl) return null;
    if (key && String(obj.key || '') !== key) return null;
    return obj;
  }

  function readStored(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.dataUrl) return null;
      try { localStorage.removeItem(key); } catch {}
      return parsed;
    } catch {
      return null;
    }
  }

  /* 讀取啟動器暫存的 PDF：window.name（同分頁記憶體，不受儲存空間限制）
     → IndexedDB（容量大）→ localStorage（舊版相容）。
     剛完成導覽時儲存空間可能尚未就緒，故重試數次後才放棄。 */
  async function getPayload() {
    const key = getQueryKey();
    const carried = readCarried(key);
    if (carried) return carried;
    if (!key) return null;
    for (let i = 0; i < 6; i += 1) {
      try {
        const val = await idbGet(key);
        if (val && typeof val === 'object' && val.dataUrl) {
          try { await idbDel(key); } catch {}
          return val;
        }
      } catch {}
      const stored = readStored(key);
      if (stored) return stored;
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return null;
  }

  function getQuerySource() {
    try {
      const params = new URLSearchParams(location.search);
      const file = String(params.get('file') || params.get('src') || '').trim();
      if (!file) return null;
      const rawName = String(params.get('name') || '').trim();
      const fallback = String(file.split('/').pop() || '附件.pdf').trim() || '附件.pdf';
      return {
        file,
        filename: rawName || fallback,
      };
    } catch {
      return null;
    }
  }

  function dataUrlToUint8Array(dataUrl) {
    const raw = String(dataUrl || '').trim();
    const comma = raw.indexOf(',');
    if (comma < 0) throw new Error('bad-data-url');
    const meta = raw.slice(0, comma).toLowerCase();
    if (!meta.includes(';base64')) throw new Error('not-base64');
    const base64 = raw.slice(comma + 1);
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function fetchPdfBytes(url) {
    const res = await fetch(String(url || '').trim(), { credentials: 'same-origin' });
    if (!res.ok) throw new Error('pdf-fetch-failed');
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  function buildShareUrl(querySource, filename) {
    if (!querySource || !querySource.file) return '';
    try {
      const url = new URL('./pdf-viewer.html', location.href);
      url.searchParams.set('file', String(querySource.file || '').trim());
      url.searchParams.set('name', String(filename || querySource.filename || '附件.pdf').trim() || '附件.pdf');
      return url.toString();
    } catch {
      return '';
    }
  }

  function shareToLine() {
    if (!currentShareUrl) {
      setStatus('這份 PDF 目前沒有可分享的公開網址。', true);
      return;
    }
    const lineUrl = `https://line.me/R/msg/text/?${encodeURIComponent(currentShareUrl)}`;
    try {
      const win = window.open(lineUrl, '_blank', 'noopener');
      if (!win) {
        location.href = lineUrl;
      }
    } catch {
      location.href = lineUrl;
    }
  }

  async function renderPdf(bytes, filename) {
    const pdfjsLib = window['pdfjs-dist/build/pdf'];
    if (!pdfjsLib) throw new Error('pdfjs-missing');
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

    const loadingTask = pdfjsLib.getDocument({ data: bytes });
    const pdf = await loadingTask.promise;
    if (titleEl) titleEl.textContent = filename;
    setStatus(`共 ${pdf.numPages} 頁`, false);

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1.35 });
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);

      const wrapper = document.createElement('section');
      wrapper.className = 'pdf-page';
      const label = document.createElement('div');
      label.className = 'page-label';
      label.textContent = `第 ${pageNumber} / ${pdf.numPages} 頁`;

      wrapper.appendChild(canvas);
      wrapper.appendChild(label);
      pagesEl.appendChild(wrapper);

      await page.render({
        canvasContext: context,
        viewport,
      }).promise;
    }
  }

  async function forceDownloadPdf() {
    if (!currentBlobUrl) {
      setStatus('PDF 尚未準備完成，請稍後再試。', true);
      return;
    }
    if (isEmbeddedRestrictedBrowser()) {
      const name = isLineBrowser() ? 'LINE 內建瀏覽器' : '目前的內建瀏覽器';
      setStatus(`${name}封鎖了直接下載。請點右上角選單「用瀏覽器開啟」，或在 PDF 頁面上長按選擇「另存新檔」。`, true);
      window.alert(`${name}封鎖了直接下載功能。\n\n解決方式：\n① 點擊右上角選單 → 選擇「用瀏覽器開啟」或「在外部瀏覽器中開啟」，即可正常下載；\n② 或直接在 PDF 頁面上長按，選擇「另存新檔/下載圖片」。`);
      return;
    }
    const a = document.createElement('a');
    a.href = currentBlobUrl;
    a.download = currentFilename;
    document.body.appendChild(a);
    try { a.click(); } catch {}
    setTimeout(() => {
      if (a && a.parentNode) a.parentNode.removeChild(a);
    }, 500);
  }

  function printPdf() {
    if (!currentBlobUrl) {
      setStatus('PDF 尚未準備完成，請稍後再試。', true);
      return;
    }
    try {
      window.print();
    } catch {
      setStatus('列印失敗，請改用「下載」後再列印。', true);
    }
  }

  async function init() {
    const payload = await getPayload();
    const querySource = getQuerySource();
    if ((!payload || !payload.dataUrl) && !querySource) {
      setStatus('找不到 PDF 資料，請回上一頁重新點選。', true);
      return;
    }

    try {
      let bytes;
      let filename = '附件.pdf';
      if (payload && payload.dataUrl) {
        filename = String(payload.filename || '附件.pdf').trim() || '附件.pdf';
        sourceUrl = String(payload.sourceUrl || './').trim() || './';
        bytes = dataUrlToUint8Array(payload.dataUrl);
        currentShareUrl = '';
      } else {
        filename = String((querySource && querySource.filename) || '附件.pdf').trim() || '附件.pdf';
        sourceUrl = String(document.referrer || './').trim() || './';
        bytes = await fetchPdfBytes(querySource.file);
        currentShareUrl = buildShareUrl(querySource, filename);
      }
      currentFilename = filename;
      if (titleEl) titleEl.textContent = filename;
      if (btnShare) btnShare.disabled = !currentShareUrl;

      const headTxt = String.fromCharCode(...bytes.slice(0, 5));
      if (headTxt !== '%PDF-') {
        setStatus('PDF 檔案內容異常，可能檔案已損毀或格式錯誤。', true);
        return;
      }

      const blob = new Blob([bytes], { type: 'application/pdf' });
      currentBlobUrl = URL.createObjectURL(blob);
      if (btnDownload) {
        btnDownload.href = currentBlobUrl;
        btnDownload.download = filename;
        btnDownload.addEventListener('click', (e) => {
          e.preventDefault();
          forceDownloadPdf();
        });
      }

      await renderPdf(bytes, filename);
    } catch (err) {
      console.error(err);
      setStatus('PDF 載入失敗，請重新上傳有效的 PDF 檔案。', true);
    }

    window.addEventListener('beforeunload', () => {
      if (currentBlobUrl) {
        try { URL.revokeObjectURL(currentBlobUrl); } catch {}
      }
    });
  }

  if (btnClose) {
    btnClose.addEventListener('click', () => {
      /* 本檢視頁是以同一分頁導覽開啟（location.href），關閉＝回到開啟本頁時的頁面。
         不可呼叫 window.close()：若整個 App 是由外部以新視窗開啟（window.opener 存在），
         window.close() 會連整個 App 一起關掉，使用者反而離開原本的頁面。 */
      try {
        if (window.history.length > 1) { window.history.back(); return; }
      } catch {}
      try {
        const src = String(sourceUrl || '').trim();
        if (src && src !== './' && !/pdf-viewer\.html/i.test(src)) { location.replace(src); return; }
      } catch {}
      location.href = './';
    });
  }

  if (btnShare) {
    btnShare.addEventListener('click', shareToLine);
  }

  if (btnPrint) {
    btnPrint.addEventListener('click', printPdf);
  }

  init();
})();
