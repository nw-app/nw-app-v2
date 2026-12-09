(function () {
  'use strict';

  const DB_NAME = 'nw_pdf_viewer';
  const STORE = 'payloads';
  const DB_VERSION = 1;

  function openDb() {
    return new Promise(function (resolve, reject) {
      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idbPut(key, value) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = function () { db.close(); resolve(); };
        tx.onerror = function () { db.close(); reject(tx.error); };
        tx.onabort = function () { db.close(); reject(tx.error); };
      });
    });
  }

  function goToViewer(key) {
    location.href = `./pdf-viewer.html?key=${encodeURIComponent(key)}`;
  }

  async function openPdfViewer(dataUrl, filename) {
    const raw = String(dataUrl || '').trim();
    if (!raw) {
      window.alert('PDF 內容不存在。');
      return;
    }
    const key = `nw_pdf_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const payload = {
      filename: String(filename || '附件.pdf').trim() || '附件.pdf',
      dataUrl: raw,
      savedAt: Date.now(),
      sourceUrl: String(location.href || './').trim() || './',
    };
    /* 優先用 IndexedDB 暫存（可容納遠大於 localStorage 的 PDF 內容，避免配額不足） */
    try {
      await idbPut(key, payload);
      goToViewer(key);
      return;
    } catch (e) {
      /* IndexedDB 不可用或寫入失敗，改用 localStorage 後援 */
    }
    try {
      localStorage.setItem(key, JSON.stringify(payload));
    } catch (e2) {
      window.alert('PDF 暫存失敗，請稍後再試。');
      return;
    }
    goToViewer(key);
  }

  window.openPdfViewer = openPdfViewer;
})();
