(function () {
  'use strict';

  const DB_NAME = 'nw_pdf_viewer';
  const STORE = 'payloads';
  const DB_VERSION = 1;
  /* 同一分頁的記憶體交接通道：window.name 會隨本次導覽帶到下一頁，
     不受儲存空間配額、無痕模式或瀏覽器回收機制的影響。 */
  const NAME_PREFIX = 'NW_PDF::';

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

  /* 把內容暫放到 window.name，供 pdf-viewer.html 於同一分頁讀取 */
  function setCarried(payload) {
    try {
      window.name = NAME_PREFIX + JSON.stringify(payload);
      return true;
    } catch (e) {
      return false;
    }
  }

  async function openPdfViewer(dataUrl, filename) {
    const raw = String(dataUrl || '').trim();
    if (!raw) {
      window.alert('PDF 內容不存在。');
      return;
    }
    const key = `nw_pdf_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const payload = {
      key: key,
      filename: String(filename || '附件.pdf').trim() || '附件.pdf',
      dataUrl: raw,
      savedAt: Date.now(),
      sourceUrl: String(location.href || './').trim() || './',
    };

    /* 通道一：window.name（記憶體，最不受環境限制） */
    const carried = setCarried(payload);

    /* 通道二：IndexedDB（可容納遠大於 localStorage 的 PDF 內容） */
    let stored = false;
    try {
      await idbPut(key, payload);
      stored = true;
    } catch (e) {
      /* IndexedDB 不可用或寫入失敗，改用 localStorage 後援 */
    }

    if (!stored) {
      try {
        localStorage.setItem(key, JSON.stringify(payload));
        stored = String(localStorage.getItem(key) || '').length > 0;
      } catch (e2) {}
    }

    /* 兩個通道都失敗才提示（只要有一個成功，檢視頁就能取得內容） */
    if (!carried && !stored) {
      window.alert('PDF 暫存失敗，請稍後再試。');
      return;
    }
    goToViewer(key);
  }

  window.openPdfViewer = openPdfViewer;
})();
