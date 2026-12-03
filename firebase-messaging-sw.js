/* Firebase Cloud Messaging 預設 Service Worker
 *
 * 說明：FCM 在未指定 serviceWorkerRegistration 時，會嘗試以固定檔名
 * ./firebase-messaging-sw.js 註冊預設 Service Worker（scope 為
 * /firebase-cloud-messaging-push-scope）。此檔若不存在或評估失敗，會導致
 * 所有 httpsCallable 呼叫（例如批次匯入住戶）被拒絕，錯誤碼為
 * messaging/failed-service-worker-registration。
 *
 * 因此本檔刻意保持「零外部相依」：不使用 importScripts 載入外部 CDN
 * （例如 gstatic），也不在頂層執行任何可能拋出例外的程式碼，確保在任何
 * 網路環境下都能成功註冊與評估。
 *
 * 實際推播 token 與背景訊息處理（對講來電等）由 js/pwa.js 註冊的 ./sw.js 負責
 * （getToken 時帶入 serviceWorkerRegistration），本檔僅用於滿足 FCM 預設註冊。
 */
self.addEventListener("install", function () {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});
