/*!
 * lane-recognize.js — 車道辨識模組（可掛載元件）
 * 內容：車道車牌辨識系統
 *   流程：取得影像 → 車牌辨識（LPRCore）→ 白名單比對 → 放行/拒絕 → 寫入 access_events
 *   另含：事件紀錄、白名單管理、車道設定（CRUD）
 * 影像來源：TP-Link Tapo C230 等 IP 攝影機之 RTSP 串流（瀏覽器無法直讀 RTSP，
 *   需先以 go2rtc / MediaMTX / ffmpeg 轉為 HLS、WebRTC 或 JPEG 快照後再於頁面播放）。
 * 資料落地：communities/{cid}/{access_events, access_whitelist, lanes}
 *
 * 對外介面：window.NwLaneRecognize.mount(containerEl, opts) -> instance
 *   opts = { communityId, db, onStatus }
 *   instance = { switchTab(tab), reload(), destroy() }
 * 供「後台內嵌（admin.js）」與「獨立頁（lane-recognize.html）」共用同一套邏輯。
 */
(function () {
  "use strict";

  var COL_EVENTS = "access_events";
  var COL_WHITELIST = "access_whitelist";
  var COL_LANES = "lanes";
  var COL_CAMCFG = "lane_cameras";
  var STORAGE_COMMUNITY = "csp_active_community_v1";
  var MAX_EVENTS = 50;
  var HLS_CDN = "https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js";
  var GO2RTC_STEPS =
    "【go2rtc 啟動步驟（Windows）】\n" +
    "1. 下載並解壓 go2rtc：\n" +
    "   https://github.com/AlexxIT/go2rtc/releases/latest/download/go2rtc_win64.zip\n" +
    "2. 於同資料夾建立 go2rtc.yaml，內容：\n" +
    "   streams:\n" +
    "     tapo_c230: rtsp://相機帳號:相機密碼@攝影機IP:554/stream1\n" +
    "   api:\n" +
    "     listen: \":1984\"\n" +
    "     origin: \"*\"   # 必填！否則瀏覽器因 CORS 無法讀取影像做辨識\n" +
    "3. 在該資料夾開 PowerShell，執行：\n" +
    "   .\\go2rtc.exe -config go2rtc.yaml\n" +
    "4. 查本機 IP：命令列輸入 ipconfig，找「IPv4 位址」，填入本頁主機欄，例如 192.168.1.10:1984\n" +
    "（本專案亦附一鍵啟動腳本：tools/go2rtc/start-go2rtc.bat）";

  var ORIGIN_LABEL = { resident: "住戶", visitor: "訪客", parking: "停車", manual: "手動" };
  var DIRECTION_LABEL = { in: "進場", out: "出場", both: "雙向" };
  var SOURCE_LABEL = { lpr: "車牌辨識", rfid: "RFID", manual: "人工" };
  var STREAM_LABEL = { local: "本機／網路攝影機", hls: "HLS 串流（.m3u8）", video: "影像網址（mp4/webm）", snapshot: "JPEG 快照網址" };

  var MARKUP =
    // 「影像畫面」分頁：攝影機名稱按鈕（預設第一台）＋三等份欄位（即時畫面／擷取畫面／車牌資訊），影像就緒後自動掃描車牌
    '<div class="parcel-list lpr-viewer" data-role="viewerPanel">' +
      '<div class="lpr-cam-subtabs" data-role="camTabs"></div>' +
      '<div data-role="viewerLiveSlot">' +
      '<div class="lpr-live-block" data-role="liveBlock">' +
      '<div class="pv-section-label">影像畫面</div>' +
      '<div class="lpr-live-grid">' +

        // 左：即時畫面
        '<div class="lpr-live-col">' +
          '<div class="lpr-col-title">即時畫面</div>' +
          '<div class="camera-wrap" data-role="cameraWrap">' +
            '<video data-role="video" autoplay playsinline muted></video>' +
            '<img data-role="streamImg" class="hidden" alt="即時影像" />' +
            '<canvas data-role="canvas" class="hidden"></canvas>' +
            '<div class="camera-placeholder" data-role="placeholder">' +
              '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />' +
                '<circle cx="12" cy="13" r="4" />' +
              '</svg>' +
              '<div data-role="hint">請於上方選擇攝影機（預設第一台），或至「即時辨識」設定影像來源</div>' +
            '</div>' +
            '<div class="scan-overlay hidden" data-role="scan">' +
              '<div class="scan-box"><div class="scan-line"></div></div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        // 中：有車牌進入畫面時自動拍照的畫面
        '<div class="lpr-live-col">' +
          '<div class="lpr-col-title">擷取畫面</div>' +
          '<div class="lpr-shot-wrap">' +
            '<img data-role="capturedImg" class="hidden" alt="擷取畫面" />' +
            '<div class="lpr-col-empty" data-role="shotEmpty">偵測到車牌時自動拍照</div>' +
          '</div>' +
        '</div>' +

        // 右：中間拍照畫面的車牌資訊分析
        '<div class="lpr-live-col">' +
          '<div class="lpr-col-title">車牌資訊</div>' +
          '<div class="lpr-info-wrap">' +
            '<div class="lpr-col-empty" data-role="infoEmpty">尚無辨識結果</div>' +
            '<div class="decision-card hidden" data-role="decisionCard">' +
              '<div class="decision-card-hd">' +
                '<div class="decision-card-title">辨識結果 <span class="plate-badge" data-role="resultBadge">汽車</span></div>' +
              '</div>' +
              '<div class="plate-display" data-role="plateDisplay">—</div>' +
              '<div class="decision-status" data-role="decisionStatus">—</div>' +
              '<div class="decision-meta" data-role="decisionMeta"></div>' +
              '<div class="plate-input-row">' +
                '<input data-role="plateInput" type="text" maxlength="12" autocomplete="off" placeholder="手動輸入或修正車牌" aria-label="車牌號碼" />' +
              '</div>' +
              '<div class="action-row" style="justify-content:stretch;">' +
                '<button class="cam-btn cam-btn-primary" type="button" data-role="btnConfirmEvent" style="flex:1;justify-content:center;">' +
                  '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' +
                  '<span>寫入事件</span>' +
                '</button>' +
                '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnCancelEvent"><span>取消</span></button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

      '</div>' +
      '<div class="ocr-progress" data-role="progress" role="status" aria-live="polite"></div>' +
      '</div>' +

      '</div>' +
    '</div>' +

    // 「即時辨識」分頁：設定區塊（影像來源／攝影機／車道與方向）＋辨識操作
    '<div class="parcel-list hidden" data-role="cameraPanel">' +
      '<div class="pv-section-label">影像來源</div>' +
      '<div class="stream-box">' +
        '<div class="field-grid two">' +
          '<div>' +
            '<label for="lprStreamMode">來源類型</label>' +
            '<select data-role="streamMode">' +
              '<option value="local">本機／網路攝影機</option>' +
              '<option value="hls">HLS 串流（.m3u8）</option>' +
              '<option value="video">影像網址（mp4/webm）</option>' +
              '<option value="snapshot">JPEG 快照網址</option>' +
            '</select>' +
          '</div>' +
          '<div>' +
            '<label>目前狀態</label>' +
            '<div style="height:44px;display:flex;align-items:center;">' +
              '<span class="stream-badge off" data-role="streamBadge">未連線</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="stream-url-row">' +
          '<div>' +
            '<label for="lprStreamUrl">影像串流網址</label>' +
            '<input data-role="streamUrl" type="text" autocomplete="off" placeholder="例如 http://192.168.1.10:1984/api/stream.m3u8?src=tapo_c230" />' +
          '</div>' +
          '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnApplyStream" style="min-height:44px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>' +
            '<span>套用並儲存</span>' +
          '</button>' +
        '</div>' +
        '<div class="stream-help">' +
          '建議：於 Tapo App 建立「相機帳號」取得 RTSP 網址 ' +
          '<code>rtsp://帳號:密碼@攝影機IP:554/stream1</code>，' +
          '再以 <b>go2rtc</b>（或 MediaMTX / ffmpeg）轉為 HLS／快照後填入上方網址。' +
          '例如 go2rtc：HLS <code>http://主機:1984/api/stream.m3u8?src=tapo_c230</code>、' +
          '快照 <code>http://主機:1984/api/frame.jpeg?src=tapo_c230</code>。' +
          '跨來源影像需該服務回應 CORS 標頭，否則瀏覽器無法擷取畫面做辨識。' +
        '</div>' +
      '</div>' +

      '<div class="pv-section-label">車牌掃描設定</div>' +
      '<div class="parcel-item" style="display:block;">' +
        '<div class="field-grid two">' +
          '<div>' +
            '<label for="lprScanSec">掃描間隔（秒）</label>' +
            '<input data-role="scanSec" id="lprScanSec" type="number" min="1" max="120" step="1" value="5" autocomplete="off" />' +
          '</div>' +
          '<div>' +
            '<label>車牌地區</label>' +
            '<div style="height:44px;display:flex;align-items:center;"><span class="stream-badge">台灣地區車牌</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="stream-help">影像就緒後，將每隔設定的秒數自動擷取一次並辨識車牌（台灣地區車牌格式），預設 5 秒、可設定 1～120 秒。</div>' +
      '</div>' +

      '<div class="pv-section-label">攝影機（RTSP 來源）</div>' +
      '<div class="lane-toolbar">' +
        '<button class="cam-btn cam-btn-primary" type="button" data-role="btnAddCam" style="min-height:40px;padding:0 16px;">' +
          '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
          '<span>新增攝影機</span>' +
        '</button>' +
      '</div>' +
      '<div data-role="camList"></div>' +

      '<div class="lpr-modal hidden" data-role="camModal">' +
        '<div class="lpr-modal-mask" data-role="camModalMask"></div>' +
        '<div class="lpr-modal-card" role="dialog" aria-modal="true" aria-labelledby="lprCamModalTitle">' +
          '<div class="lpr-modal-hd">' +
            '<div class="lpr-modal-title" id="lprCamModalTitle" data-role="camModalTitle">新增攝影機</div>' +
            '<button class="lpr-modal-x" type="button" data-role="camModalClose" aria-label="關閉">&#215;</button>' +
          '</div>' +
          '<div class="lpr-steps" data-role="camSteps">' +
            '<div class="lpr-step" data-step="1"><span class="lpr-step-no">1</span><span class="lpr-step-tx">基本資訊</span></div>' +
            '<div class="lpr-step" data-step="2"><span class="lpr-step-no">2</span><span class="lpr-step-tx">帳號與串流</span></div>' +
            '<div class="lpr-step" data-step="3"><span class="lpr-step-no">3</span><span class="lpr-step-tx">go2rtc 主機</span></div>' +
            '<div class="lpr-step" data-step="4"><span class="lpr-step-no">4</span><span class="lpr-step-tx">確認</span></div>' +
          '</div>' +
          '<div class="lpr-modal-bd">' +
            '<div class="lpr-pane" data-role="camStep1">' +
              '<div class="field-grid"><div><label for="lprWzName">攝影機名稱（選填）</label><input data-role="wzName" type="text" maxlength="30" autocomplete="off" placeholder="例如：大門入口" /></div></div>' +
              '<div class="field-grid two">' +
                '<div><label for="lprWzIp">攝影機 IP</label><input data-role="wzIp" type="text" autocomplete="off" placeholder="例如 192.168.1.50" /></div>' +
                '<div><label for="lprWzPort">RTSP 連接埠</label><input data-role="wzPort" type="text" autocomplete="off" value="554" placeholder="554" /></div>' +
              '</div>' +
              '<div class="stream-help">填入 Tapo C230 的區域網路 IP。連接埠一般為 <code>554</code>；若不確定請保持預設。</div>' +
            '</div>' +
            '<div class="lpr-pane hidden" data-role="camStep2">' +
              '<div class="field-grid two">' +
                '<div><label for="lprWzUser">相機帳號</label><input data-role="wzUser" type="text" autocomplete="off" placeholder="Tapo App 建立的相機帳號" /></div>' +
                '<div><label for="lprWzPass">相機密碼</label><input data-role="wzPass" type="password" autocomplete="new-password" placeholder="相機帳號的密碼" /></div>' +
              '</div>' +
              '<div class="field-grid"><div><label for="lprWzStream">串流</label><select data-role="wzStream"><option value="stream1">stream1（高畫質）</option><option value="stream2">stream2（低畫質）</option></select></div></div>' +
              '<div class="stream-help">請於 Tapo App → 進階設定 → 相機帳號 建立專用帳密。辨識車牌建議使用 <b>stream1</b>（高畫質）。</div>' +
            '</div>' +
            '<div class="lpr-pane hidden" data-role="camStep3">' +
              '<div class="field-grid two">' +
                '<div><label for="lprWzHost">go2rtc 主機位址</label><input data-role="wzHost" type="text" autocomplete="off" placeholder="例如 192.168.1.10:1984" /></div>' +
                '<div><label for="lprWzSrc">go2rtc 串流名稱</label><input data-role="wzSrc" type="text" autocomplete="off" value="tapo_c230" placeholder="tapo_c230" /></div>' +
              '</div>' +
              '<div class="stream-help">瀏覽器無法直讀 RTSP，需以 <b>go2rtc</b> 轉為 HLS。主機填執行 go2rtc 的位址（含連接埠，預設 <code>:1984</code>）；<b>串流名稱</b>必須與 <code>go2rtc.yaml</code> 內 <code>streams:</code> 的鍵名一致（HLS 網址的 <code>src</code> 會用它）。</div>' +
              '<div class="lane-toolbar" style="margin-top:8px;">' +
                '<button class="cam-btn cam-btn-secondary" type="button" data-role="wzDetectIp" style="min-height:40px;padding:0 14px;">' +
                  '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>' +
                  '<span>偵測本機 IP 並填入</span>' +
                '</button>' +
                '<button class="cam-btn cam-btn-secondary" type="button" data-role="wzTest" style="min-height:40px;padding:0 14px;">' +
                  '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>' +
                  '<span>測試連線</span>' +
                '</button>' +
                '<button class="cam-btn cam-btn-ghost" type="button" data-role="wzCopyStart" style="min-height:40px;padding:0 14px;">' +
                  '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
                  '<span>複製 go2rtc 啟動步驟</span>' +
                '</button>' +
              '</div>' +
            '</div>' +
            '<div class="lpr-pane hidden" data-role="camStep4">' +
              '<div class="lpr-review">' +
                '<div><label for="lprWzRtsp">RTSP 網址（複製後貼到 go2rtc 設定）</label>' +
                  '<div class="lpr-copy-row"><input data-role="wzRtsp" type="text" readonly /><button class="cam-btn cam-btn-secondary" type="button" data-role="wzCopyRtsp">複製</button></div>' +
                '</div>' +
                '<div><label for="lprWzHls">HLS 網址（瀏覽器可直接播放）</label>' +
                  '<div class="lpr-copy-row"><input data-role="wzHls" type="text" readonly /><button class="cam-btn cam-btn-secondary" type="button" data-role="wzCopyHls">複製</button></div>' +
                '</div>' +
              '</div>' +
              '<label class="lpr-check"><input type="checkbox" data-role="wzApply" /> 完成後立即套用為目前影像來源</label>' +
              '<div class="stream-help">go2rtc 服務需回應 CORS 標頭，否則瀏覽器無法擷取畫面做辨識。</div>' +
            '</div>' +
          '</div>' +
          '<div class="lpr-wz-hint" data-role="wzHint"></div>' +
          '<div class="lpr-modal-ft">' +
            '<button class="cam-btn cam-btn-ghost" type="button" data-role="wzCancel">取消</button>' +
            '<div class="lpr-modal-ft-right">' +
              '<button class="cam-btn cam-btn-secondary" type="button" data-role="wzPrev">上一步</button>' +
              '<button class="cam-btn cam-btn-primary" type="button" data-role="wzNext">下一步</button>' +
              '<button class="cam-btn cam-btn-primary" type="button" data-role="wzFinish">完成</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div class="pv-section-label">車道與方向</div>' +
      '<div class="field-grid two">' +
        '<div>' +
          '<label for="lprLaneSelect">車道</label>' +
          '<select data-role="laneSelect"></select>' +
        '</div>' +
        '<div>' +
          '<label for="lprDirectionSelect">方向</label>' +
          '<select data-role="directionSelect">' +
            '<option value="in">進場</option>' +
            '<option value="out">出場</option>' +
          '</select>' +
        '</div>' +
      '</div>' +

      '<div data-role="cameraLiveSlot"></div>' +

      '<div class="pv-section-label">手動登錄事件</div>' +
      '<div class="parcel-item" style="display:block;">' +
        '<div class="field-grid two">' +
          '<div><label for="lprManualType">車輛類型</label><select data-role="manualType"><option value="car">汽車</option><option value="moto">機車</option></select></div>' +
          '<div><label for="lprManualDirection">方向</label><select data-role="manualDirection"><option value="in">進場</option><option value="out">出場</option></select></div>' +
        '</div>' +
        '<div class="field-grid">' +
          '<div><label for="lprManualPlate">車牌號碼</label><input data-role="manualPlate" type="text" maxlength="12" autocomplete="off" placeholder="例如：ABC-1234" style="text-transform:uppercase;font-family:Consolas,monospace;font-weight:800;letter-spacing:2px;" /></div>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;">' +
          '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnManualEvent">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="20 6 9 17 4 12"/></svg>' +
            '<span>比對並寫入事件</span>' +
          '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="parcel-list hidden" data-role="eventsPanel">' +
      '<div class="lane-toolbar">' +
        '<div class="type-switch" data-role="eventFilter" role="group" aria-label="事件篩選">' +
          '<button type="button" class="active" data-filter="all">全部</button>' +
          '<button type="button" data-filter="allow">放行</button>' +
          '<button type="button" data-filter="deny">拒絕</button>' +
        '</div>' +
        '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnReloadEvents" style="min-height:40px;padding:0 14px;">' +
          '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>' +
          '<span>重新整理</span>' +
        '</button>' +
      '</div>' +
      '<div data-role="eventsList"></div>' +
    '</div>' +

    '<div class="parcel-list hidden" data-role="whitelistPanel">' +
      '<div class="pv-section-label">新增白名單</div>' +
      '<div class="parcel-item" style="display:block;">' +
        '<div class="field-grid two">' +
          '<div><label for="lprWlKeyType">類型</label><select data-role="wlKeyType"><option value="plate">車牌</option><option value="rfid">RFID</option></select></div>' +
          '<div><label for="lprWlOrigin">來源</label><select data-role="wlOrigin"><option value="resident">住戶</option><option value="visitor">訪客</option><option value="parking">停車</option><option value="manual">手動</option></select></div>' +
        '</div>' +
        '<div class="field-grid two">' +
          '<div><label for="lprWlKey">車牌／標籤號</label><input data-role="wlKey" type="text" maxlength="24" autocomplete="off" placeholder="例如：ABC-1234" style="text-transform:uppercase;font-family:Consolas,monospace;font-weight:800;letter-spacing:1px;" /></div>' +
          '<div><label for="lprWlUnit">戶號（選填）</label><input data-role="wlUnit" type="text" maxlength="20" autocomplete="off" placeholder="例如：A-12F" /></div>' +
        '</div>' +
        '<div class="field-grid">' +
          '<div><label for="lprWlValidTo">有效期限（選填）</label><input data-role="wlValidTo" type="datetime-local" /></div>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;">' +
          '<button class="cam-btn cam-btn-primary" type="button" data-role="btnAddWhitelist">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
            '<span>新增白名單</span>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="pv-section-label">白名單清單</div>' +
      '<div class="lane-toolbar">' +
        '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnReloadWhitelist" style="min-height:40px;padding:0 14px;">' +
          '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>' +
          '<span>重新整理</span>' +
        '</button>' +
      '</div>' +
      '<div data-role="whitelistList"></div>' +
    '</div>' +

    '<div class="parcel-list hidden" data-role="lanesPanel">' +
      '<div class="pv-section-label">新增車道</div>' +
      '<div class="parcel-item" style="display:block;">' +
        '<div class="field-grid two">' +
          '<div><label for="lprLnName">名稱</label><input data-role="lnName" type="text" maxlength="30" autocomplete="off" placeholder="例如：大門入口" /></div>' +
          '<div><label for="lprLnDirection">方向</label><select data-role="lnDirection"><option value="in">進場</option><option value="out">出場</option><option value="both">雙向</option></select></div>' +
        '</div>' +
        '<div class="field-grid two">' +
          '<div><label for="lprLnStreamType">影像來源</label><select data-role="lnStreamType"><option value="local">本機／網路攝影機</option><option value="hls">HLS 串流（.m3u8）</option><option value="video">影像網址（mp4/webm）</option><option value="snapshot">JPEG 快照網址</option></select></div>' +
          '<div><label for="lprLnStreamUrl">影像串流網址</label><input data-role="lnStreamUrl" type="text" autocomplete="off" placeholder="例如 http://192.168.1.10:1984/api/stream.m3u8?src=tapo_c230" /></div>' +
        '</div>' +
        '<div class="field-grid two">' +
          '<div><label for="lprLnAutoOpen">自動開閘</label><select data-role="lnAutoOpen"><option value="true">啟用</option><option value="false">停用</option></select></div>' +
          '<div><label for="lprLnEnabled">狀態</label><select data-role="lnEnabled"><option value="true">啟用</option><option value="false">停用</option></select></div>' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;">' +
          '<button class="cam-btn cam-btn-primary" type="button" data-role="btnAddLane">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
            '<span>新增車道</span>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="pv-section-label">車道清單</div>' +
      '<div class="lane-toolbar">' +
        '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnReloadLanes" style="min-height:40px;padding:0 14px;">' +
          '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>' +
          '<span>重新整理</span>' +
        '</button>' +
      '</div>' +
      '<div data-role="lanesList"></div>' +
    '</div>';

  var ROLES = [
    "viewerPanel", "cameraPanel", "eventsPanel", "whitelistPanel", "lanesPanel",
    "camTabs",
    "liveBlock", "viewerLiveSlot", "cameraLiveSlot",
    "video", "streamImg", "canvas", "capturedImg", "cameraWrap", "placeholder", "hint", "scan",
    "shotEmpty", "infoEmpty",
    "streamMode", "streamUrl", "btnApplyStream", "streamBadge",
    "btnAddCam", "camList",
    "camModal", "camModalMask", "camModalTitle", "camModalClose", "camSteps",
    "camStep1", "camStep2", "camStep3", "camStep4",
    "wzName", "wzIp", "wzPort", "wzUser", "wzPass", "wzStream", "wzHost",
    "wzRtsp", "wzHls", "wzCopyRtsp", "wzCopyHls", "wzApply", "wzHint",
    "wzDetectIp", "wzCopyStart", "wzTest", "wzSrc",
    "wzCancel", "wzPrev", "wzNext", "wzFinish",
    "progress", "scanSec",
    "decisionCard", "resultBadge", "plateDisplay", "plateInput", "decisionStatus", "decisionMeta",
    "btnConfirmEvent", "btnCancelEvent",
    "laneSelect", "directionSelect", "manualType", "manualPlate", "manualDirection", "btnManualEvent",
    "eventsList", "eventFilter", "btnReloadEvents",
    "whitelistList", "btnReloadWhitelist", "wlKeyType", "wlOrigin", "wlKey", "wlUnit", "wlValidTo", "btnAddWhitelist",
    "lanesList", "btnReloadLanes", "lnName", "lnDirection", "lnAutoOpen", "lnEnabled", "lnStreamType", "lnStreamUrl", "btnAddLane",
  ];

  function escapeHtml(v) {
    var s = String(v == null ? "" : v);
    return s.replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c;
    });
  }

  function toDate(v) {
    if (!v) return null;
    if (typeof v.toDate === "function") { try { return v.toDate(); } catch (_e) {} }
    if (v instanceof Date) return v;
    var d = new Date(v);
    return Number.isFinite(d.getTime()) ? d : null;
  }

  function formatDateTime(v) {
    var d = toDate(v);
    if (!d) return "";
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }

  function resolveCommunityId() {
    var keyFromUrl = "", saved = "";
    try { keyFromUrl = String(new URLSearchParams(location.search).get("c") || "").trim(); } catch (_e) {}
    try { saved = String(localStorage.getItem(STORAGE_COMMUNITY) || "").trim(); } catch (_e) {}
    return keyFromUrl || saved || "default";
  }

  function initFirebase() {
    try {
      var fb = typeof firebase !== "undefined" ? firebase : null;
      if (!fb) return null;
      try { fb.initializeApp(window.FIREBASE_CONFIG || {}); } catch (_e) {}
      var db = fb.firestore();
      try {
        db.settings({
          experimentalAutoDetectLongPolling: true,
          experimentalForceLongPolling: true,
          useFetchStreams: false,
          ignoreUndefinedProperties: true,
        });
      } catch (_e) {}
      return db;
    } catch (_e) { return null; }
  }

  function loadHlsScript(cb) {
    if (window.Hls) return cb(null);
    var s = document.createElement("script");
    s.src = HLS_CDN;
    s.async = true;
    s.onload = function () { cb(null); };
    s.onerror = function () { cb(new Error("hls.js 載入失敗，請確認網路連線")); };
    document.head.appendChild(s);
  }

  function mount(container, opts) {
    if (!container || typeof container.appendChild !== "function") return null;
    opts = opts || {};

    var root = document.createElement("div");
    root.className = "lpr-root";
    root.innerHTML = MARKUP;
    container.innerHTML = "";
    container.appendChild(root);

    var state = {
      db: null,
      communityId: "default",
      userId: "",
      laneId: "",
      direction: "in",
      lanes: [],
      whitelistMap: {},
      whitelistList: [],
      events: [],
      eventFilter: "all",
      stream: null,
      hls: null,
      hlsErr: "",
      hlsSync: null,
      snapTimer: null,
      snapFrame: null, // 最近一張「已完整載入」的快照影格（供辨識擷取，避免換圖瞬間抓不到影像）
      snapCors: true,  // 快照是否帶 CORS（帶了才能擷取畫布做辨識）
      snapCorsFails: 0, // 帶 CORS 連續載入失敗次數（連續多次才判定來源確實不支援 CORS）
      facing: "environment",
      cameraOn: false,
      streamType: "local",
      streamUrl: "",
      activeCamId: "",
      cams: [],
      camsLoaded: false,
      autoRec: false,
      autoTimer: null,
      scanSec: 5,
      ocrBusy: false,
      ocrWarm: false,
      prevRoiGray: null, // 上一次車牌帶狀區域灰階（供畫面變動判斷）
      currentType: "car",
      pending: null,
      authUnsub: null,
      destroyed: false,
    };
    var els = {};

    function setProgress(msg, active) {
      if (!els.progress) return;
      var t = String(msg || "").trim();
      els.progress.textContent = t;
      els.progress.classList.toggle("active", !!(active && t.length > 0));
    }

    function plateKey(s) { return window.LPRCore.stripDash(String(s || "")).toUpperCase(); }

    function getActiveLane() {
      for (var i = 0; i < state.lanes.length; i++) if (state.lanes[i].id === state.laneId) return state.lanes[i];
      return null;
    }

    function laneName(id) {
      for (var i = 0; i < state.lanes.length; i++) if (state.lanes[i].id === id) return state.lanes[i].name || id;
      return id || "未設定";
    }

    // ------- 影像來源 ---------------------------------------------------------
    function setStreamConfig(cfg, silent) {
      cfg = cfg || {};
      state.streamType = cfg.streamType || "local";
      state.streamUrl = String(cfg.streamUrl || "");
      if (els.streamMode) els.streamMode.value = state.streamType;
      if (els.streamUrl) els.streamUrl.value = state.streamUrl;
      updateStreamBadge();
      if (!silent) setProgress("影像來源已設定：" + (STREAM_LABEL[state.streamType] || state.streamType), false);
    }

    function updateStreamBadge() {
      if (!els.streamBadge) return;
      var on = state.cameraOn;
      els.streamBadge.className = "stream-badge" + (on ? "" : " off");
      els.streamBadge.textContent = on
        ? ("連線中｜" + (STREAM_LABEL[state.streamType] || state.streamType))
        : "未連線";
    }

    function applyStreamFromUI() {
      var mode = els.streamMode ? String(els.streamMode.value || "local") : "local";
      var url = els.streamUrl ? String(els.streamUrl.value || "").trim() : "";
      setStreamConfig({ streamType: mode, streamUrl: url }, true);
      saveLaneStream();
      return startSource();
    }

    function saveLaneStream() {
      if (!state.db || !state.laneId) return Promise.resolve();
      return state.db.collection("communities").doc(state.communityId).collection(COL_LANES).doc(state.laneId)
        .update({ streamType: state.streamType, streamUrl: state.streamUrl, updatedAt: firebase.firestore.FieldValue.serverTimestamp() })
        .catch(function () {});
    }

    // ------- 攝影機清單＋Step-by-Step 新增精靈 ---------------------------------
    //   以 Firestore 為主要來源（communities/{cid}/lane_cameras/config），跨裝置同步；
    //   另存 localStorage 作為離線快取：lpr_lane_cam_{communityId}
    //   陣列元素：{ id, name, ip, port, user, pass, stream, host, src }
    var wizState = { step: 1, editId: "" };

    function camStoreKey() { return "lpr_lane_cam_" + (state.communityId || "default"); }
    function genCamId() { return "cam_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
    function normalizeCams(list) {
      var out = (Array.isArray(list) ? list : (list && typeof list === "object" ? [list] : []))
        .filter(function (c) { return c && typeof c === "object"; });
      out.forEach(function (c) { if (!c.id) c.id = genCamId(); });
      return out;
    }
    function camDocRef() {
      if (!state.db || !state.communityId) return null;
      return state.db.collection("communities").doc(state.communityId).collection(COL_CAMCFG).doc("config");
    }
    function readLocalCams() {
      var raw = null;
      try { raw = JSON.parse(localStorage.getItem(camStoreKey()) || "null"); } catch (_e) { raw = null; }
      return normalizeCams(raw);
    }
    function loadCams() {
      if (!state.camsLoaded) { state.cams = readLocalCams(); state.camsLoaded = true; }
      return state.cams.slice();
    }
    function saveCams(list) {
      state.cams = normalizeCams(list);
      state.camsLoaded = true;
      try { localStorage.setItem(camStoreKey(), JSON.stringify(state.cams)); } catch (_e) {}
      var ref = camDocRef();
      if (ref) {
        var payload = { list: state.cams };
        try { payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp(); } catch (_e) {}
        ref.set(payload, { merge: true }).catch(function () {});
      }
    }
    // 先以本機快取立即顯示，再向雲端同步（雲端優先；雲端尚無資料時把本機清單上傳）
    function hydrateCams() {
      loadCams();
      renderCamList();
      var ref = camDocRef();
      if (!ref) return;
      ref.get().then(function (snap) {
        if (state.destroyed) return;
        var remote = snap && snap.exists && Array.isArray(snap.data().list) ? snap.data().list : null;
        if (remote) {
          state.cams = normalizeCams(remote);
          state.camsLoaded = true;
          try { localStorage.setItem(camStoreKey(), JSON.stringify(state.cams)); } catch (_e) {}
          renderCamList();
          autoSelectFirstCam();
        } else if (state.cams.length) {
          saveCams(state.cams);
        }
      }).catch(function () {});
    }

    function buildRtsp(v) {
      v = v || {};
      if (!v.ip || !v.user) return "";
      var port = v.port || "554";
      var auth = encodeURIComponent(v.user) + (v.pass ? ":" + encodeURIComponent(v.pass) : "") + "@";
      return "rtsp://" + auth + v.ip + ":" + port + "/" + (v.stream || "stream1");
    }
    function normHost(v) {
      if (!v || !v.host) return "";
      return String(v.host).replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    }
    function streamName(v) {
      var n = v && v.src ? String(v.src).trim() : "";
      return n || "tapo_c230";
    }
    function buildHls(v) {
      var host = normHost(v);
      return host ? ("http://" + host + "/api/stream.m3u8?src=" + encodeURIComponent(streamName(v))) : "";
    }
    function buildSnap(v) {
      var host = normHost(v);
      return host ? ("http://" + host + "/api/frame.jpeg?src=" + encodeURIComponent(streamName(v))) : "";
    }

    function wizVals() {
      return {
        name: els.wzName ? String(els.wzName.value || "").trim() : "",
        ip: els.wzIp ? String(els.wzIp.value || "").trim() : "",
        port: els.wzPort ? String(els.wzPort.value || "").trim() : "554",
        user: els.wzUser ? String(els.wzUser.value || "").trim() : "",
        pass: els.wzPass ? String(els.wzPass.value || "") : "",
        stream: els.wzStream ? String(els.wzStream.value || "stream1") : "stream1",
        host: els.wzHost ? String(els.wzHost.value || "").trim() : "",
        src: els.wzSrc ? String(els.wzSrc.value || "").trim() : "",
      };
    }
    function wizHint(msg) { if (els.wzHint) els.wzHint.textContent = String(msg || ""); }
    function wizRefresh() {
      var v = wizVals();
      if (els.wzRtsp) els.wzRtsp.value = buildRtsp(v);
      if (els.wzHls) els.wzHls.value = buildHls(v);
      if (els.wzApply) els.wzApply.disabled = !buildHls(v);
    }
    function renderWizard() {
      var step = wizState.step;
      var panes = [els.camStep1, els.camStep2, els.camStep3, els.camStep4];
      for (var i = 0; i < panes.length; i++) if (panes[i]) panes[i].classList.toggle("hidden", (i + 1) !== step);
      if (els.camSteps) {
        els.camSteps.querySelectorAll(".lpr-step").forEach(function (el) {
          var n = parseInt(el.getAttribute("data-step"), 10);
          el.classList.toggle("active", n === step);
          el.classList.toggle("done", n < step);
        });
      }
      if (els.wzPrev) els.wzPrev.classList.toggle("hidden", step === 1);
      if (els.wzNext) els.wzNext.classList.toggle("hidden", step === 4);
      if (els.wzFinish) els.wzFinish.classList.toggle("hidden", step !== 4);
      if (step === 4) wizRefresh();
      wizHint("");
    }

    function openCamWizard(id) {
      if (!els.camModal) return;
      wizState.editId = id || "";
      var cam = null;
      if (id) {
        var list = loadCams();
        for (var i = 0; i < list.length; i++) if (list[i].id === id) cam = list[i];
      }
      cam = cam || {};
      if (els.camModalTitle) els.camModalTitle.textContent = id ? "編輯攝影機" : "新增攝影機";
      if (els.wzName) els.wzName.value = cam.name || "";
      if (els.wzIp) els.wzIp.value = cam.ip || "";
      if (els.wzPort) els.wzPort.value = cam.port || "554";
      if (els.wzUser) els.wzUser.value = cam.user || "";
      if (els.wzPass) els.wzPass.value = cam.pass || "";
      if (els.wzStream) els.wzStream.value = cam.stream || "stream1";
      if (els.wzHost) els.wzHost.value = cam.host || "";
      if (els.wzSrc) els.wzSrc.value = cam.src || "tapo_c230";
      if (els.wzApply) els.wzApply.checked = false;
      wizState.step = 1;
      wizRefresh();
      els.camModal.classList.remove("hidden");
      setTimeout(function () { if (els.wzIp) { try { els.wzIp.focus(); } catch (_e) {} } }, 40);
    }

    function closeCamWizard() {
      if (els.camModal) els.camModal.classList.add("hidden");
      wizState.editId = "";
    }

    function wizNext() {
      var v = wizVals();
      if (wizState.step === 1) {
        if (!v.ip) { wizHint("請先輸入攝影機 IP（例如 192.168.1.50）。"); return; }
      } else if (wizState.step === 2) {
        if (!v.user) { wizHint("請輸入相機帳號（於 Tapo App 建立的「相機帳號」）。"); return; }
      }
      if (wizState.step < 4) { wizState.step += 1; renderWizard(); }
    }
    function wizPrev() { if (wizState.step > 1) { wizState.step -= 1; renderWizard(); } }

    function wizFinish() {
      var v = wizVals();
      if (!v.ip) { wizState.step = 1; renderWizard(); wizHint("請先輸入攝影機 IP。"); return; }
      if (!v.user) { wizState.step = 2; renderWizard(); wizHint("請輸入相機帳號。"); return; }
      var list = loadCams();
      var id = wizState.editId || genCamId();
      var record = { id: id, name: v.name, ip: v.ip, port: v.port || "554", user: v.user, pass: v.pass, stream: v.stream || "stream1", host: v.host, src: v.src || "tapo_c230" };
      var found = false;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) { list[i] = record; found = true; }
      if (!found) list.push(record);
      saveCams(list);
      renderCamList();
      var apply = !!(els.wzApply && els.wzApply.checked);
      closeCamWizard();
      if (apply) applyCam(record);
      else setProgress("已儲存攝影機「" + (record.name || record.ip) + "」。", false);
    }

    function applyCam(cam) {
      var hls = buildHls(cam);
      if (cam && cam.id) state.activeCamId = cam.id;
      setStreamConfig({ streamType: hls ? "hls" : "snapshot", streamUrl: hls || buildSnap(cam) }, true);
      saveLaneStream();
      renderCamTabs();
      setProgress("已套用攝影機「" + (cam.name || cam.ip) + "」為影像來源，正在開啟影像...", true);
      return startSource();
    }

    function removeCam(id) {
      saveCams(loadCams().filter(function (c) { return c.id !== id; }));
      renderCamList();
      setProgress("已刪除攝影機。", false);
    }

    function fallbackCopy(text, done) {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "readonly");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        done();
      } catch (_e) { wizHint("複製失敗，請手動選取網址。"); }
    }
    function copyText(text, done) {
      if (!text) { wizHint("尚無網址可複製。"); return; }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
          return;
        }
      } catch (_e) {}
      fallbackCopy(text, done);
    }

    // 以 WebRTC ICE 候選嘗試取得本機區網 IP（不保證成功，失敗時回呼空字串）
    function detectLocalIp(cb) {
      var done = false;
      var finish = function (ip) { if (done) return; done = true; cb(ip || ""); };
      var RTC = window.RTCPeerConnection || window.webkitRTCPeerConnection;
      if (!RTC) { finish(""); return; }
      try {
        var pc = new RTC({ iceServers: [] });
        pc.createDataChannel("lpr");
        pc.onicecandidate = function (e) {
          if (!e || !e.candidate) return;
          var m = /([0-9]{1,3}(?:\.[0-9]{1,3}){3})/.exec(String(e.candidate.candidate || ""));
          if (m && !/^(0\.|127\.|169\.254\.)/.test(m[1])) finish(m[1]);
        };
        pc.createOffer().then(function (o) { return pc.setLocalDescription(o); }).catch(function () {});
        setTimeout(function () { finish(""); try { pc.close(); } catch (_e) {} }, 1800);
      } catch (_e) { finish(""); }
    }

    // 單次連線探測；mode 可為 "cors"（可讀取狀態）或 "no-cors"（判斷主機是否可達）
    function probeUrl(url, mode) {
      return new Promise(function (resolve) {
        var ac = (typeof AbortController !== "undefined") ? new AbortController() : null;
        var timer = setTimeout(function () { if (ac) ac.abort(); }, 6000);
        fetch(url, { method: "GET", mode: mode, cache: "no-store", signal: ac ? ac.signal : undefined })
          .then(function (r) { clearTimeout(timer); resolve({ ok: true, status: r.status, type: r.type }); })
          .catch(function (e) { clearTimeout(timer); resolve({ ok: false, name: (e && e.name) || "", message: (e && e.message) || "" }); });
      });
    }

    // 「影像畫面」分頁上方的子子分頁：以攝影機名稱列出，點選即切換該台影像
    function renderCamTabs() {
      if (!els.camTabs) return;
      var cams = loadCams();
      if (!cams.length) {
        els.camTabs.innerHTML = '<span class="lpr-cam-subtabs-empty">尚未新增攝影機，請至「即時辨識」分頁新增 RTSP 來源。</span>';
        return;
      }
      var activeId = state.activeCamId || (cams[0] && cams[0].id) || "";
      els.camTabs.innerHTML = cams.map(function (c) {
        var on = c.id === activeId;
        return '<button type="button" class="lpr-cam-subtab' + (on ? " active" : "") + '" data-cam-tab="' + escapeHtml(c.id) + '">' +
          escapeHtml(c.name || c.ip || "未命名攝影機") + '</button>';
      }).join("");
    }

    // 預設選取第一台攝影機並自動開啟影像（僅在尚未選取攝影機且影像未開啟時）
    function autoSelectFirstCam() {
      if (state.destroyed || state.activeCamId || state.cameraOn) return;
      var cams = loadCams();
      if (!cams.length) return;
      applyCam(cams[0]);
    }

    function renderCamList() {
      renderCamTabs();
      if (!els.camList) return;
      var cams = loadCams();
      if (!cams.length) {
        els.camList.innerHTML = '<div class="empty-state">尚無攝影機，請點「新增攝影機」以 Step-by-Step 方式加入 RTSP 來源。</div>';
        return;
      }
      els.camList.innerHTML = cams.map(function (c) {
        var meta = (c.ip || "") + (c.port ? ":" + c.port : "");
        meta += c.host ? (" · go2rtc " + c.host) : " · 未設定 go2rtc";
        meta += c.stream ? (" · " + c.stream) : "";
        return '<div class="list-item cam-item" data-cam-id="' + escapeHtml(c.id) + '">' +
          '<div class="list-item-main">' +
            '<div class="list-item-plate">' + escapeHtml(c.name || "未命名攝影機") + '</div>' +
            '<div class="list-item-meta">' + escapeHtml(meta) + '</div>' +
          '</div>' +
          '<div class="cam-item-actions">' +
            '<button class="cam-btn cam-btn-primary" type="button" data-cam-act="use" style="min-height:36px;padding:0 12px;">套用</button>' +
            '<button class="cam-btn cam-btn-secondary" type="button" data-cam-act="edit" style="min-height:36px;padding:0 12px;">編輯</button>' +
            '<button class="cam-btn cam-btn-ghost" type="button" data-cam-act="del" style="min-height:36px;padding:0 12px;">刪除</button>' +
          '</div>' +
        '</div>';
      }).join("");
    }

    async function startSource() {
      stopSource();
      updateStreamBadge();
      if (state.streamType === "local") return openCameraLocal();
      if (!state.streamUrl) { setProgress("請先輸入影像串流網址。", true); return false; }
      if (state.streamType === "hls") return startHls();
      if (state.streamType === "video") return startVideoUrl();
      if (state.streamType === "snapshot") return startSnapshot();
      return false;
    }

    function onSourceReady() {
      state.cameraOn = true;
      state.prevRoiGray = null; // 新來源就緒，重置畫面變動基準
      if (els.placeholder) els.placeholder.classList.add("hidden");
      if (els.btnToggleLabel) els.btnToggleLabel.textContent = "關閉影像";
      if (els.btnCapture) els.btnCapture.disabled = false;
      if (els.scan) els.scan.classList.remove("hidden");
      if (els.capturedImg) els.capturedImg.classList.add("hidden");
      if (els.shotEmpty) els.shotEmpty.classList.remove("hidden");
      if (els.decisionCard) els.decisionCard.classList.add("hidden");
      if (els.infoEmpty) els.infoEmpty.classList.remove("hidden");
      updateStreamBadge();
      // 影像就緒即自動開始車牌辨識（無需手動點「自動辨識」）
      if (!state.autoRec) {
        if (state.ocrWarm) startAutoRec();
        else warmupTesseract().then(function () {
          if (!state.destroyed && state.cameraOn) startAutoRec();
        });
      }
    }

    async function openCameraLocal() {
      if (!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function")) {
        setProgress("此裝置或瀏覽器不支援本機攝影機，請改用影像串流來源或手動登錄事件。", true);
        return false;
      }
      setProgress("正在開啟攝影機（若出現權限提示請選擇「允許」）...", true);
      try {
        if (els.video) els.video.classList.remove("hidden");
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
        if (els.video) {
          els.video.srcObject = stream;
          try { await els.video.play(); } catch (_e) {}
        }
        setProgress("影像已開啟。", false);
        onSourceReady();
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
        state.cameraOn = false;
        return false;
      }
    }

    function hlsFailMsg(prefix) {
      return prefix + "。請依序檢查：①go2rtc 是否已啟動（可直接在瀏覽器開 HLS 網址測試，或回步驟 3 按「測試連線」）" +
        "②go2rtc 主機 IP／:1984 是否正確且同網段 " +
        "③「go2rtc 串流名稱」需與 go2rtc.yaml 的 streams 鍵名一致（HLS 網址 src 要對得上）" +
        "④go2rtc 需回應 CORS 標頭。";
    }

    // 由 go2rtc HLS 網址推導出對應的 JPEG 快照網址（非 go2rtc 網址則回空字串）
    function go2rtcSnapUrl(url) {
      var u = String(url || "");
      if (u.indexOf("/api/stream.m3u8") < 0) return "";
      return u.replace("/api/stream.m3u8", "/api/frame.jpeg");
    }

    // HLS 播放失敗後的處理：go2rtc 網址自動退回 JPEG 快照，確保一定看得到畫面
    function afterHlsFail(label) {
      var snap = go2rtcSnapUrl(state.streamUrl);
      if (snap) {
        setStreamConfig({ streamType: "snapshot", streamUrl: snap }, true);
        startSnapshot();
        setProgress("HLS 無法播放，已自動改用 JPEG 快照模式顯示畫面" +
          (state.hlsErr ? ("（錯誤：" + state.hlsErr + "）") : "") + "。", false);
        return true;
      }
      setProgress(hlsFailMsg(label) + (state.hlsErr ? ("（錯誤：" + state.hlsErr + "）") : ""), true);
      return false;
    }

    function sourceReady() {
      setProgress("HLS 串流已連線。", false);
      onSourceReady();
      return true;
    }

    // 追趕直播邊緣：HLS 直播若因緩衝而落後，播放速率維持 1.0 時延遲會持續累積且不會自動追上。
    // 定時檢查落後量，一旦過大即直接跳到接近直播邊緣（保留約 0.4 秒緩衝），把延遲壓在約 1 秒內。
    function stopLiveEdgeSync() {
      if (state.hlsSync) { clearInterval(state.hlsSync); state.hlsSync = null; }
    }
    function startLiveEdgeSync(v) {
      stopLiveEdgeSync();
      if (!v) return;
      state.hlsSync = setInterval(function () {
        try {
          if (state.destroyed || !v || v.paused || v.ended) return;
          var b = v.buffered;
          if (!b || b.length === 0) return;
          var end = b.end(b.length - 1);
          var lag = end - v.currentTime;
          if (lag > 2) v.currentTime = Math.max(0, end - 0.4);
        } catch (_e) {}
      }, 2000);
    }

    // 以 hls.js（MSE）播放；成功＝實際解出畫面才算連線成功
    // 註：go2rtc 的 HLS 為 0.5 秒短切片、清單常只有 2 段，
    //     故關閉 lowLatencyMode 並把 liveSyncDurationCount 設為 1，避免 hls.js 一直等待而不出畫面。
    //     另以 maxLiveSyncPlaybackRate（自動加速追趕）與「追趕直播邊緣」抑制延遲累積。
    function playViaHls(v) {
      return new Promise(function (res) {
        try {
          stopLiveEdgeSync();
          if (state.hls) { try { state.hls.destroy(); } catch (_e) {} state.hls = null; }
          var Hls = window.Hls;
          // go2rtc 的 HLS 為極短切片（0.5 秒）且清單常僅 2 段，預設參數容易在數秒後觸發
          // mediaError／fragParsingError 而 FATAL 凍結。以下採「寬容」參數並保留大量重試，
          // 避免中途放棄；若仍遇媒體錯誤則嘗試 recoverMediaError() 復原。
          var hls = new Hls({
            lowLatencyMode: false,
            liveDurationInfinity: true,
            liveSyncDurationCount: 1,
            liveMaxLatencyDurationCount: 3,
            maxBufferLength: 4,
            maxMaxBufferLength: 8,
            backBufferLength: 0,
            maxLiveSyncPlaybackRate: 1.5,
            manifestLoadingTimeOut: 20000,
            manifestLoadingMaxRetry: 20,
            levelLoadingTimeOut: 20000,
            levelLoadingMaxRetry: 20,
            fragLoadingTimeOut: 20000,
            fragLoadingMaxRetry: 30,
            fragLoadingRetryDelay: 300,
            fragLoadingMaxRetryTimeout: 8000,
            appendErrorMaxRetry: 10,
          });
          state.hls = hls;
          state.hlsErr = "";
          var done = false;
          var poll = null;
          var recoverCount = 0;
          var finish = function (ok) {
            if (done) return; done = true;
            if (poll) clearInterval(poll);
            if (ok) { startLiveEdgeSync(v); }
            else {
              stopLiveEdgeSync();
              if (state.hls) { try { state.hls.destroy(); } catch (_e2) {} state.hls = null; }
            }
            res(ok);
          };
          // 真正成功＝已解出畫面（有影像尺寸）
          poll = setInterval(function () {
            if (v.videoWidth > 0 && v.readyState >= 2) finish(true);
          }, 250);
          hls.on(Hls.Events.ERROR, function (_evt, data) {
            if (!data || !data.fatal) return;
            state.hlsErr = String(data.details || data.type || "unknown");
            // 媒體錯誤（含 fragParsingError）先嘗試復原，避免直接放棄
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recoverCount < 2) {
              recoverCount++;
              try { hls.recoverMediaError(); return; } catch (_e5) {}
            }
            finish(false);
          });
          hls.loadSource(state.streamUrl);
          hls.attachMedia(v);
          setTimeout(function () { try { v.play().catch(function () {}); } catch (_e3) {} }, 300);
          setTimeout(function () { finish(false); }, 20000);
        } catch (_e4) { res(false); }
      }).then(function (ok) {
        if (!ok) return false;
        return v.play().then(function () { return true; }).catch(function () { return true; });
      });
    }

    // 以瀏覽器原生播放 m3u8；withCors 決定是否加 crossorigin 屬性
    function playViaNative(v, withCors) {
      return new Promise(function (res) {
        var done = false;
        var timer = null;
        var onMeta = function () { cleanup(); finish(true); };
        var onErr = function () { cleanup(); finish(false); };
        var cleanup = function () {
          if (timer) clearTimeout(timer);
          v.removeEventListener("loadedmetadata", onMeta);
          v.removeEventListener("error", onErr);
        };
        var finish = function (r) { if (done) return; done = true; res(r); };
        v.addEventListener("loadedmetadata", onMeta);
        v.addEventListener("error", onErr);
        if (withCors) v.setAttribute("crossorigin", "anonymous");
        else v.removeAttribute("crossorigin");
        v.src = state.streamUrl;
        timer = setTimeout(function () { cleanup(); finish(false); }, 8000);
      }).then(function (ok) {
        if (!ok) { stopLiveEdgeSync(); return false; }
        startLiveEdgeSync(v);
        return v.play().then(function () { return true; }).catch(function () { return true; });
      });
    }

    async function startHls() {
      setProgress("正在連線 HLS 串流…", true);
      var v = els.video;
      if (!v) return false;
      try {
        v.classList.remove("hidden");
        v.muted = true;

        // 先嘗試載入 hls.js（離線或 CDN 失敗也不阻塞，會退回原生）
        await new Promise(function (res) { loadHlsScript(function () { res(); }); });
        var canMse = !!(window.Hls && window.Hls.isSupported());
        var ua = String(navigator.userAgent || "");
        var isSafari = /safari/i.test(ua) && !/chrome|chromium|crios|edg|android/i.test(ua);
        var canNative = !!(v.canPlayType && v.canPlayType("application/vnd.apple.mpegurl"));

        // 1) 非 Safari 且有 MSE → 優先 hls.js（最可靠，且畫布不會被污染）
        if (canMse && !isSafari) {
          if (await playViaHls(v)) return sourceReady();
          if (canNative && await playViaNative(v, true)) return sourceReady();
          return afterHlsFail("hls.js 無法播放串流");
        }

        // 2) Safari / iOS → 原生優先；失敗再去掉 CORS 屬性重試，最後退回 hls.js
        if (canNative) {
          if (await playViaNative(v, true)) return sourceReady();
          // 去掉 crossorigin 再試（可播放但畫布可能被污染，導致擷取辨識失敗）
          if (await playViaNative(v, false)) return sourceReady();
          if (canMse && await playViaHls(v)) return sourceReady();
          return afterHlsFail("原生 HLS 無法播放");
        }

        // 3) 只有 MSE
        if (canMse) {
          if (await playViaHls(v)) return sourceReady();
          return afterHlsFail("hls.js 無法播放串流");
        }

        setProgress("此瀏覽器不支援 HLS 播放，請改用其他來源類型（例如 JPEG 快照）。", true);
        return false;
      } catch (err) {
        setProgress("HLS 播放失敗：" + (err && err.message ? err.message : "未知錯誤") + "（" +
          "請確認網址可連線且回應 CORS 標頭）", true);
        return false;
      }
    }

    async function startVideoUrl() {
      setProgress("正在載入影像…", true);
      var v = els.video;
      if (!v) return false;
      try {
        v.classList.remove("hidden");
        v.setAttribute("crossorigin", "anonymous");
        v.muted = true;
        var okVideo = await new Promise(function (res) {
          var done = false;
          var finish = function (r) { if (done) return; done = true; res(r); };
          v.addEventListener("loadedmetadata", function () { finish(true); }, { once: true });
          v.addEventListener("error", function () { finish(false); }, { once: true });
          v.src = state.streamUrl;
          setTimeout(function () { finish(false); }, 6000);
        });
        if (!okVideo) { setProgress("影像載入失敗：請確認網址可連線，且來源允許跨來源存取（CORS）。", true); return false; }
        try { await v.play(); } catch (_e) {}
        setProgress("影像已載入。", false);
        onSourceReady();
        return true;
      } catch (err) {
        setProgress("影像載入失敗：" + (err && err.message ? err.message : "未知錯誤"), true);
        return false;
      }
    }

    function startSnapshot() {
      var img = els.streamImg;
      if (!img) return false;
      // 以「獨立預載」方式取得影格：先把新影格載入成暫存的 Image，成功後才顯示，
      // 並保留最近一張已完整載入的影格。這樣即使顯示用 img 正在換圖（naturalWidth 會暫時為 0），
      // 辨識擷取仍可取得有效影格，不會誤判為「尚未取得影像」。
      state.snapFrame = null;
      state.snapCors = true; // 先帶 crossorigin（來源有回 CORS 才能擷取畫布做辨識）
      state.snapCorsFails = 0;
      img.setAttribute("crossorigin", "anonymous");
      img.classList.remove("hidden");
      if (els.video) els.video.classList.add("hidden");
      if (state.snapTimer) { clearInterval(state.snapTimer); state.snapTimer = null; }
      setProgress("正在讀取快照影像…", true);
      loadSnapshotFrame();
      state.snapTimer = setInterval(loadSnapshotFrame, 1200);
      setProgress("快照來源已啟用（每 1.2 秒更新）。", false);
      onSourceReady();
      return true;
    }

    function loadSnapshotFrame() {
      if (state.destroyed || !els.streamImg) return;
      var base = state.streamUrl;
      var url = base + (base.indexOf("?") >= 0 ? "&" : "?") + "_ts=" + Date.now();
      var pre = new Image();
      if (state.snapCors) pre.crossOrigin = "anonymous";
      pre.onload = function () {
        if (state.destroyed) return;
        state.snapCorsFails = 0;
        state.snapFrame = pre;                          // 最新已載入影格（供辨識擷取）
        if (els.streamImg) els.streamImg.src = pre.src;  // 顯示（同網址多為快取，不重複下載）
      };
      pre.onerror = function () {
        if (state.destroyed) return;
        if (state.snapCors) {
          // 先重試幾次，避免來源暫時無回應就誤判為不支援 CORS
          state.snapCorsFails = (state.snapCorsFails || 0) + 1;
          if (state.snapCorsFails < 3) { setTimeout(loadSnapshotFrame, 400); return; }
          // 來源未回應 CORS 標頭：退回「僅顯示」模式（可看到畫面，但無法擷取畫布做辨識）
          state.snapCors = false;
          state.snapFrame = null;
          if (els.streamImg) els.streamImg.removeAttribute("crossorigin");
          setProgress("此快照來源未提供 CORS 標頭，已改為「僅顯示」模式（可看到畫面，但無法直接辨識）；建議改用 HLS 串流作為來源。", false);
          loadSnapshotFrame();
          return;
        }
        setProgress("快照讀取失敗：請確認網址可連線（例如 http://主機:1984/api/frame.jpeg?src=tapo_c230）。", true);
      };
      pre.src = url;
    }

    function stopSource(clearHint) {
      stopAutoRec();
      stopLiveEdgeSync();
      state.prevRoiGray = null; // 來源停止，清除畫面變動基準
      state.snapFrame = null;   // 清除快照影格快取
      if (state.snapTimer) { clearInterval(state.snapTimer); state.snapTimer = null; }
      if (state.hls) { try { state.hls.destroy(); } catch (_e) {} state.hls = null; }
      if (state.stream) {
        try { state.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (_e) {} }); } catch (_e) {}
        state.stream = null;
      }
      if (els.video) {
        try { els.video.pause(); } catch (_e) {}
        els.video.srcObject = null;
        try { els.video.removeAttribute("src"); els.video.load(); } catch (_e) {}
        els.video.classList.remove("hidden");
      }
      if (els.streamImg) {
        els.streamImg.classList.add("hidden");
        try { els.streamImg.removeAttribute("src"); } catch (_e) {}
      }
      state.cameraOn = false;
      if (els.btnToggleLabel) els.btnToggleLabel.textContent = "開啟影像";
      if (els.btnCapture) els.btnCapture.disabled = true;
      if (els.scan) els.scan.classList.add("hidden");
      if (els.capturedImg) els.capturedImg.classList.add("hidden");
      if (els.shotEmpty) els.shotEmpty.classList.remove("hidden");
      if (els.decisionCard) els.decisionCard.classList.add("hidden");
      if (els.infoEmpty) els.infoEmpty.classList.remove("hidden");
      if (clearHint !== false && els.placeholder) els.placeholder.classList.remove("hidden");
      updateStreamBadge();
    }

    async function switchFacing() {
      if (state.streamType !== "local") {
        setProgress("僅本機攝影機支援翻轉鏡頭。", true);
        return;
      }
      state.facing = (state.facing === "environment" ? "user" : "environment");
      if (state.cameraOn) {
        var prev = state.facing === "environment" ? "user" : "environment";
        var ok = await openCameraLocal();
        if (!ok) state.facing = prev;
      }
    }

    // ------- 車牌偵測 / 高解析擷取 -------------------------------------------
    // 流程：影格 → 偵測車牌區域（邊緣能量＋長寬比＋畫面變動）→ 裁切車牌區域
    //       → 放大為高解析 → 顯示於 img → OCR 分析該車牌影像。
    var PLATE_ROI = { x: 0, y: 0, w: 1, h: 1 }; // 車牌搜尋區域＝整個畫面（畫面相對比例），避免車牌落在中央帶狀區外而漏拍
    var PLATE_ENERGY_MIN = 14; // 搜尋區域最高邊緣能量門檻（低於視為無車牌）
    var MOTION_MIN = 3.5;      // 畫面變動門檻（低於視為靜止，不觸發擷取）

    // 將來源元素畫到原始解析度畫布；尺寸為 0 或尚未解碼時回傳 null
    function drawToCanvas(el, w, h) {
      if (!el || !w || !h) return null;
      var cv = document.createElement("canvas");
      cv.width = w; cv.height = h;
      var ctx = cv.getContext("2d");
      if (!ctx) return null;
      try { ctx.drawImage(el, 0, 0, w, h); } catch (_e) { return null; }
      return cv;
    }

    // 畫布是否可讀（跨來源影像在未取得 CORS 時會被「污染」，讀取像素時擲回例外）
    function canvasReadable(cv) {
      try { cv.getContext("2d").getImageData(0, 0, 1, 1); return true; }
      catch (_e) { return false; }
    }

    // 取得目前影格的原始解析度畫布（影片或快照影像）。
    // 依來源型態依序嘗試可用的元素，避免單一元素在換圖／尚未解碼時被誤判為「沒有影像」。
    function grabFrameCanvas() {
      if (state.streamType === "snapshot") {
        // 優先使用「已完整載入」的最新快照影格，避免顯示用 img 換圖瞬間 naturalWidth 為 0
        if (state.snapFrame && state.snapFrame.naturalWidth) {
          var sc = drawToCanvas(state.snapFrame, state.snapFrame.naturalWidth, state.snapFrame.naturalHeight);
          if (sc) return sc;
        }
      }
      var order = state.streamType === "snapshot"
        ? [{ el: els.streamImg, img: true }, { el: els.video, img: false }]
        : [{ el: els.video, img: false }, { el: els.streamImg, img: true }];
      for (var i = 0; i < order.length; i++) {
        var el = order[i].el;
        if (!el) continue;
        if (el.classList && el.classList.contains("hidden")) continue;
        var w = order[i].img ? (el.naturalWidth || 0) : (el.videoWidth || 0);
        var h = order[i].img ? (el.naturalHeight || 0) : (el.videoHeight || 0);
        var cv = drawToCanvas(el, w, h);
        if (cv) return cv;
      }
      return null;
    }

    // 取得影格（含短暫重試）：畫面剛開始串流時可能尚未就緒，稍候再試幾次
    async function grabFrameCanvasRetry() {
      var cv = grabFrameCanvas();
      if (cv) return cv;
      for (var i = 0; i < 4 && !state.destroyed; i++) {
        await new Promise(function (r) { setTimeout(r, 250); });
        cv = grabFrameCanvas();
        if (cv) return cv;
      }
      return null;
    }

    // 將車牌帶狀區域縮圖為灰階（供偵測與畫面變動判斷）
    function roiGray(cv) {
      var W = cv.width, H = cv.height;
      var rx = Math.round(W * PLATE_ROI.x), ry = Math.round(H * PLATE_ROI.y);
      var rw = Math.round(W * PLATE_ROI.w), rh = Math.round(H * PLATE_ROI.h);
      if (rw < 16 || rh < 8) return null;
      var dw = Math.max(16, Math.min(640, rw));
      var dh = Math.max(8, Math.round(rh * (dw / rw)));
      var sc = document.createElement("canvas");
      sc.width = dw; sc.height = dh;
      var sctx = sc.getContext("2d");
      if (!sctx) return null;
      sctx.drawImage(cv, rx, ry, rw, rh, 0, 0, dw, dh);
      var imgData;
      try { imgData = sctx.getImageData(0, 0, dw, dh); } catch (_e) { return null; }
      var px = imgData.data;
      var gray = new Uint8ClampedArray(dw * dh);
      for (var i = 0, j = 0; i < px.length; i += 4, j++) {
        gray[j] = (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) | 0;
      }
      return { data: gray, w: dw, h: dh, rx: rx, ry: ry, rw: rw, rh: rh, W: W, H: H };
    }

    // 畫面變動判斷：與上一次的帶狀灰階比較平均差
    function frameMotion(roi) {
      var prev = state.prevRoiGray;
      state.prevRoiGray = roi.data;
      if (!prev || prev.length !== roi.data.length) return { motion: true, diff: 999 };
      var sum = 0;
      for (var i = 0; i < roi.data.length; i++) {
        var d = roi.data[i] - prev[i];
        sum += d < 0 ? -d : d;
      }
      var avg = sum / roi.data.length;
      return { motion: avg >= MOTION_MIN, diff: avg };
    }

    // 以積分圖計算各候選矩形邊緣能量，找出最像車牌（高邊緣＋符合長寬比）的區域
    function detectPlateBox(roi) {
      var dw = roi.w, dh = roi.h, gray = roi.data;
      var grad = new Float32Array(dw * dh);
      for (var y = 1; y < dh - 1; y++) {
        for (var x = 1; x < dw - 1; x++) {
          var gi = y * dw + x;
          var dx = gray[gi + 1] - gray[gi - 1];
          var dy = gray[gi + dw] - gray[gi - dw];
          grad[gi] = Math.abs(dx) + Math.abs(dy);
        }
      }
      // 屏蔽攝影機 OSD 日期時間戳（通常在畫面頂部／底部）：
      // 這些數字高邊緣能量且長寬比落在車牌區間，會被誤判為車牌。
      var osdTop = Math.max(2, Math.round(dh * 0.20)); // 頂部 20%（涵蓋大型 OSD）
      var osdBot = Math.max(2, Math.round(dh * 0.15)); // 底部 15%
      for (var ty = 0; ty < osdTop; ty++) { for (var tx = 0; tx < dw; tx++) grad[ty * dw + tx] = 0; }
      for (var by = dh - osdBot; by < dh; by++) { for (var bx = 0; bx < dw; bx++) grad[by * dw + bx] = 0; }
      var iw = dw + 1;
      var integral = new Float64Array(iw * (dh + 1));
      for (var yy = 0; yy < dh; yy++) {
        var rowSum = 0;
        for (var xx = 0; xx < dw; xx++) {
          rowSum += grad[yy * dw + xx];
          integral[(yy + 1) * iw + (xx + 1)] = integral[yy * iw + (xx + 1)] + rowSum;
        }
      }
      function regionSum(x0, y0, x1, y1) {
        return integral[y1 * iw + x1] - integral[y0 * iw + x1] - integral[y1 * iw + x0] + integral[y0 * iw + x0];
      }
      var best = null, bestScore = -1;
      for (var bwFrac = 0.06; bwFrac <= 0.60; bwFrac += 0.02) {
        var bw = Math.round(dw * bwFrac);
        if (bw < 16) continue;
        for (var ar = 2.0; ar <= 5.0; ar += 0.5) {
          var bh = Math.round(bw / ar);
          if (bh < 6 || bh > dh * 0.7) continue;
          var stepX = Math.max(2, Math.round(bw * 0.2));
          var stepY = Math.max(2, Math.round(bh * 0.33));
          for (var by = 0; by + bh <= dh; by += stepY) {
            for (var bx = 0; bx + bw <= dw; bx += stepX) {
              var e = regionSum(bx, by, bx + bw, by + bh) / (bw * bh);
              if (e > bestScore) { bestScore = e; best = { x: bx, y: by, w: bw, h: bh }; }
            }
          }
        }
      }
      if (!best) return null;
      // 拒絕框中心落在 OSD 區域（頂部 20% 或底部 15%）的偵測結果，避免截到時間戳
      var centerY = best.y + best.h / 2;
      if (centerY < osdTop || centerY > dh - osdBot) return null;
      // 縮圖座標 → 原始畫面座標（含帶狀區位移），並加上少許外擴
      var scx = roi.rw / dw, scy = roi.rh / dh;
      var padX = Math.round(best.w * scx * 0.06) + 4;
      var padY = Math.round(best.h * scy * 0.12) + 3;
      var x = Math.max(0, roi.rx + Math.round(best.x * scx) - padX);
      var y = Math.max(0, roi.ry + Math.round(best.y * scy) - padY);
      var w = Math.round(best.w * scx) + padX * 2;
      var h = Math.round(best.h * scy) + padY * 2;
      w = Math.min(w, roi.W - x); h = Math.min(h, roi.H - y);
      if (w < 16 || h < 8) return null;
      return { x: x, y: y, w: w, h: h, score: bestScore };
    }

    // 由原始影格裁切車牌區域並放大成高解析 JPEG（字元高度趨近 Tesseract 最佳區間）
    function cropPlateHighRes(cv, box) {
      if (!cv || !box || box.w < 8 || box.h < 6) return null;
      try {
        var tmp = document.createElement("canvas");
        tmp.width = box.w; tmp.height = box.h;
        var tctx = tmp.getContext("2d");
        if (!tctx) return null;
        tctx.drawImage(cv, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
        // 高解析放大：確保輸出寬度至少 640px、高度至少 160px
        var scale = Math.max(1, 640 / box.w, 160 / box.h);
        var outW = Math.round(box.w * scale);
        var outH = Math.round(box.h * scale);
        var out = els.canvas || document.createElement("canvas");
        out.width = outW; out.height = outH;
        var octx = out.getContext("2d");
        if (!octx) return null;
        octx.imageSmoothingEnabled = true;
        octx.imageSmoothingQuality = "high";
        octx.drawImage(tmp, 0, 0, outW, outH);
        return out.toDataURL("image/jpeg", 0.95);
      } catch (_e) { return null; }
    }

    function showCaptured(dataUrl) {
      if (!els.capturedImg || !dataUrl) return;
      els.capturedImg.src = dataUrl;
      els.capturedImg.classList.remove("hidden");
      if (els.shotEmpty) els.shotEmpty.classList.add("hidden");
    }

    async function warmupTesseract() {
      if (typeof Tesseract === "undefined" || typeof window.LPRCore === "undefined") return false;
      if (state.ocrWarm) return true;
      var ok = await window.LPRCore.warmup(setProgress);
      if (ok) {
        state.ocrWarm = true;
        setProgress(!state.cameraOn
          ? "OCR 模組就緒，影像就緒後將自動掃描車牌。"
          : "OCR 模組就緒，將自動掃描車牌。", false);
      }
      return ok;
    }

    async function runOCRAggregate(dataUrl) {
      if (state.ocrBusy) return null;
      state.ocrBusy = true;
      try {
        var best = await window.LPRCore.recognizePlate(dataUrl, {
          type: state.currentType,
          onProgress: setProgress,
        });
        if (best) state.ocrWarm = true;
        return best;
      } finally {
        state.ocrBusy = false;
      }
    }

    // ------- 決策 / 事件 ------------------------------------------------------
    function decide(plate) {
      var key = plateKey(plate);
      if (!key) return { decision: "deny", entry: null, reason: "無有效車牌" };
      var entry = state.whitelistMap[key];
      if (!entry) return { decision: "deny", entry: null, reason: "不在白名單" };
      if (entry.status && entry.status !== "active")
        return { decision: "deny", entry: entry, reason: "白名單狀態：" + (entry.status === "revoked" ? "已撤銷" : "已逾期") };
      var now = Date.now();
      if (entry.validFrom && Number(entry.validFrom) > now) return { decision: "deny", entry: entry, reason: "尚未生效" };
      if (entry.validTo && Number(entry.validTo) < now) return { decision: "deny", entry: entry, reason: "已逾期" };
      return { decision: "allow", entry: entry, reason: "白名單相符" };
    }

    function renderDecision(base) {
      if (!els.decisionCard) return;
      if (els.infoEmpty) els.infoEmpty.classList.add("hidden");
      els.decisionCard.classList.remove("hidden", "allow", "deny");
      els.decisionCard.classList.add(base.decision === "allow" ? "allow" : "deny");
      if (els.resultBadge) {
        els.resultBadge.textContent = base.type === "moto" ? "機車" : "汽車";
        els.resultBadge.className = "plate-badge " + (base.type === "moto" ? "moto" : "car");
      }
      if (els.plateDisplay) els.plateDisplay.textContent = base.plate ? window.LPRCore.formatPlate(base.plate) : "（未偵測到）";
      if (els.plateInput) els.plateInput.value = base.plate ? window.LPRCore.stripDash(base.plate) : "";
      if (els.decisionStatus) {
        els.decisionStatus.className = "decision-status " + (base.decision === "allow" ? "allow" : "deny");
        els.decisionStatus.textContent = (base.decision === "allow" ? "放行" : "拒絕") + "｜" + base.reason;
      }
      if (els.decisionMeta) {
        var chips = [];
        chips.push('<span class="parcel-meta-item"><b>車道</b>' + escapeHtml(laneName(state.laneId)) + "</span>");
        chips.push('<span class="parcel-meta-item"><b>方向</b>' + (DIRECTION_LABEL[state.direction] || state.direction) + "</span>");
        chips.push('<span class="parcel-meta-item"><b>來源</b>' + (SOURCE_LABEL[base.sourceType] || base.sourceType) + "</span>");
        if (typeof base.confidence === "number") chips.push('<span class="parcel-meta-item"><b>信心度</b>' + base.confidence + "%</span>");
        var e = base.entry;
        if (e) {
          chips.push('<span class="parcel-meta-item"><b>來源別</b>' + escapeHtml(ORIGIN_LABEL[e.origin] || e.origin || "—") + "</span>");
          if (e.unit) chips.push('<span class="parcel-meta-item"><b>戶號</b>' + escapeHtml(e.unit) + "</span>");
        }
        els.decisionMeta.innerHTML = chips.join("");
      }
      try { if (els.decisionCard.scrollIntoView) els.decisionCard.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_e) {}
    }

    async function writeEvent(payload) {
      if (!state.db) { setProgress("尚未連線資料庫，無法寫入事件。", true); return null; }
      try {
        var col = state.db.collection("communities").doc(state.communityId).collection(COL_EVENTS);
        var doc = Object.assign({
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        }, payload);
        var ref = await col.add(doc);
        setProgress((payload.decision === "allow" ? "已放行並寫入事件：" : "已拒絕並寫入事件：") +
          window.LPRCore.formatPlate(payload.plate || ""), payload.decision !== "allow");
        await loadEvents();
        return ref.id;
      } catch (err) {
        setProgress("寫入事件失敗：" + (err && err.message ? err.message : "未知錯誤"), true);
        return null;
      }
    }

    function buildEventPayload(base) {
      var lane = getActiveLane();
      return {
        laneId: state.laneId || "",
        direction: state.direction,
        sourceType: base.sourceType,
        plate: base.plate || "",
        plateKey: plateKey(base.plate),
        rfidTag: base.rfidTag || "",
        confidence: typeof base.confidence === "number" ? base.confidence : 0,
        decision: base.decision,
        matchedRefId: base.entry ? (base.entry.id || "") : "",
        gateOpened: base.decision === "allow" && (!lane || lane.autoOpen !== false),
        imageUrl: "",
      };
    }

    async function confirmPending() {
      if (!state.pending) return;
      var raw = els.plateInput ? els.plateInput.value : "";
      var plate = window.LPRCore.normalizePlate(raw) || state.pending.plate || "";
      var d = decide(plate);
      var payload = buildEventPayload({ plate: plate, sourceType: state.pending.sourceType, confidence: state.pending.confidence, decision: d.decision, entry: d.entry });
      if (els.btnConfirmEvent) els.btnConfirmEvent.disabled = true;
      await writeEvent(payload);
      if (els.btnConfirmEvent) els.btnConfirmEvent.disabled = false;
      state.pending = null;
      if (els.decisionCard) els.decisionCard.classList.add("hidden");
      if (els.infoEmpty) els.infoEmpty.classList.remove("hidden");
    }

    async function doCaptureAndRecognize() {
      if (!state.cameraOn) { setProgress("影像尚未就緒，暫不進行辨識。", true); return; }

      // 1) 取得目前影格（原始解析度畫布）；畫面剛就緒時可能還沒解碼，會短暫重試
      var cv = await grabFrameCanvasRetry();
      if (!cv) {
        setProgress("尚未取得影像（畫面尚未就緒或跨來源受限）。請稍候 1~2 秒再試，或確認串流服務已回應 CORS。", true);
        return;
      }
      // 跨來源影像若未取得 CORS 授權，畫布會被污染而無法讀取像素
      if (!canvasReadable(cv)) {
        setProgress("已取得畫面，但無法讀取影像內容（來源未提供 CORS 標頭）。若使用 go2rtc，請在 go2rtc.yaml 的 api 區塊加上 origin: \"*\" 後重啟 go2rtc。", true);
        return;
      }

      // 2) 車牌帶狀區域縮圖，並與前一格比較判斷畫面是否有變動
      var roi = roiGray(cv);
      if (!roi) { setProgress("影像區域不足，暫時無法偵測車牌。", true); return; }
      var motion = frameMotion(roi);

      // 3) 偵測車牌區域（邊緣能量＋長寬比）；未達門檻視為畫面中沒有車牌
      var box = detectPlateBox(roi);
      if (!box || box.score < PLATE_ENERGY_MIN) {
        setProgress(motion.motion ? "畫面變動中，尚未偵測到符合車牌特徵的區域。" : "未偵測到車牌畫面，持續監看中...", false);
        return;
      }

      // 4) 偵測到車牌 → 裁切車牌畫面並放大為高解析（暫不截取顯示，待 OCR 確認是否為數字車牌）
      var dataUrl = cropPlateHighRes(cv, box);
      if (!dataUrl) { setProgress("車牌區域裁切失敗，請調整攝影機畫面。", true); return; }

      // 5) 系統依「擷取畫面的車牌圖片」進行高解析 OCR，並以台灣新式／舊式車牌編碼原則分析
      setProgress("已偵測到車牌區域，正在進行高解析 OCR 分析（台灣新式／舊式車牌）...", false);
      var best = await runOCRAggregate(dataUrl);
      // 非數字不拍攝：辨識結果不含數字時，不觸發「擷取畫面」img 的截取
      if (!best || !best.plate || !/[0-9]/.test(best.plate)) {
        setProgress("已偵測車牌區域，但未辨識出含數字的車牌號碼，不截取畫面。請調整角度或光線。", true);
        return;
      }

      // 6) 確認辨識出含數字的車牌 → 才截取並顯示於「擷取畫面」img
      showCaptured(dataUrl);
      var d = decide(best.plate);
      state.pending = { sourceType: "lpr", confidence: best.confidence || 0 };
      renderDecision({
        plate: best.plate,
        type: (best.rule && best.rule.type) || state.currentType,
        confidence: best.confidence || 0,
        sourceType: "lpr",
        decision: d.decision,
        reason: d.reason,
        entry: d.entry,
      });
      setProgress("辨識完成：" + (best.rule ? best.rule.label : "") + " 信心度 " + (best.confidence || 0) + "%。請確認後寫入事件。", d.decision !== "allow");
    }

    function scanIntervalMs() {
      var sec = parseInt(state.scanSec, 10);
      if (!(sec >= 1 && sec <= 120)) sec = 5;
      return sec * 1000;
    }

    function startAutoRec() {
      if (state.autoTimer) return;
      if (!state.cameraOn) { setProgress("影像尚未就緒，稍後將自動開始掃描。", true); return; }
      state.autoRec = true;
      var sec = Math.round(scanIntervalMs() / 1000);
      setProgress("自動車牌掃描已開啟，每 " + sec + " 秒自動擷取一次（台灣地區車牌）。", false);
      var tick = async function () {
        if (state.destroyed || !state.autoRec) return;
        if (state.cameraOn && !state.ocrBusy) { await doCaptureAndRecognize(); }
        state.autoTimer = setTimeout(tick, scanIntervalMs());
      };
      state.autoTimer = setTimeout(tick, 1500);
    }

    function stopAutoRec() {
      state.autoRec = false;
      if (state.autoTimer) { clearTimeout(state.autoTimer); state.autoTimer = null; }
    }

    // 掃描間隔設定（儲存於本機；預設 5 秒，可設定 1～120 秒）
    function scanSecKey() { return "lpr_scan_sec_" + (state.communityId || "default"); }
    function loadScanSec() {
      var n = 5;
      try {
        var v = parseInt(localStorage.getItem(scanSecKey()), 10);
        if (v >= 1 && v <= 120) n = v;
      } catch (_e) {}
      state.scanSec = n;
      if (els.scanSec) els.scanSec.value = String(n);
    }
    function saveScanSec(raw) {
      var n = parseInt(raw, 10);
      if (!(n >= 1 && n <= 120)) n = 5;
      state.scanSec = n;
      try { localStorage.setItem(scanSecKey(), String(n)); } catch (_e) {}
      if (els.scanSec) els.scanSec.value = String(n);
    }
    function bindScanSec() {
      if (!els.scanSec) return;
      els.scanSec.addEventListener("change", function () {
        saveScanSec(els.scanSec.value);
        if (state.autoRec) { stopAutoRec(); startAutoRec(); }
        setProgress("掃描間隔已設為每 " + state.scanSec + " 秒。", false);
      });
    }

    // ------- 車道 CRUD --------------------------------------------------------
    async function loadLanes() {
      if (!state.db) return;
      try {
        var snap = await state.db.collection("communities").doc(state.communityId).collection(COL_LANES).get();
        var list = [];
        snap.forEach(function (doc) {
          var d = doc.data() || {};
          list.push({
            id: doc.id, name: d.name || "", direction: d.direction || "in",
            autoOpen: d.autoOpen !== false, enabled: d.enabled !== false,
            streamType: d.streamType || "local", streamUrl: d.streamUrl || "",
            createdAt: d.createdAt || null,
          });
        });
        list.sort(function (a, b) {
          var ta = toDate(a.createdAt), tb = toDate(b.createdAt);
          return (ta ? ta.getTime() : 0) - (tb ? tb.getTime() : 0);
        });
        state.lanes = list;
        renderLaneSelect();
        renderLanes();
      } catch (err) {
        if (els.lanesList) els.lanesList.innerHTML = '<div class="empty-state">載入車道失敗：' + escapeHtml(err && err.message ? err.message : "未知錯誤") + '</div>';
      }
    }

    function renderLaneSelect() {
      if (!els.laneSelect) return;
      var html = "";
      if (!state.lanes.length) {
        html = '<option value="">（尚未設定車道）</option>';
        if (!state.laneId) state.laneId = "";
      } else {
        for (var i = 0; i < state.lanes.length; i++) {
          var l = state.lanes[i];
          html += '<option value="' + escapeHtml(l.id) + '">' + escapeHtml(l.name || l.id) + (l.enabled === false ? "（停用）" : "") + "</option>";
        }
        var exists = state.lanes.some(function (l) { return l.id === state.laneId; });
        if (!exists) state.laneId = state.lanes[0].id;
      }
      els.laneSelect.innerHTML = html;
      els.laneSelect.value = state.laneId;
      var lane = getActiveLane();
      if (lane && lane.streamType) setStreamConfig({ streamType: lane.streamType, streamUrl: lane.streamUrl }, true);
    }

    function renderLanes() {
      if (!els.lanesList) return;
      if (!state.lanes.length) { els.lanesList.innerHTML = '<div class="empty-state">尚未設定車道</div>'; return; }
      els.lanesList.innerHTML = state.lanes.map(function (l) {
        var streamInfo = l.streamType && l.streamType !== "local"
          ? " · 影像：" + (STREAM_LABEL[l.streamType] || l.streamType) + (l.streamUrl ? " (" + escapeHtml(l.streamUrl) + ")" : "")
          : " · 影像：本機／網路攝影機";
        return ('<div class="list-item" data-id="' + escapeHtml(l.id) + '">' +
          '<div class="list-item-main">' +
            '<div class="list-item-title">' + escapeHtml(l.name || l.id) +
              ' <span class="status-tag ' + (l.enabled === false ? "revoked" : "active") + '">' + (l.enabled === false ? "停用" : "啟用") + '</span>' +
            '</div>' +
            '<div class="list-item-meta">方向：' + (DIRECTION_LABEL[l.direction] || l.direction) + ' · 自動開閘：' + (l.autoOpen ? "啟用" : "停用") + escapeHtml(streamInfo) + '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;">' +
            '<button class="cam-btn cam-btn-ghost" type="button" style="padding:0 10px;min-height:36px;" data-use-lane="' + escapeHtml(l.id) + '">套用</button>' +
            '<button class="cam-btn cam-btn-ghost" type="button" style="padding:0 10px;min-height:36px;" data-del-lane="' + escapeHtml(l.id) + '" aria-label="刪除車道">' +
              '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M17 6V4a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v2"/></svg>' +
            '</button>' +
          '</div></div>');
      }).join("");
      els.lanesList.querySelectorAll("[data-use-lane]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = String(btn.getAttribute("data-use-lane") || "").trim();
          state.laneId = id;
          if (els.laneSelect) els.laneSelect.value = id;
          var lane = getActiveLane();
          if (lane && lane.streamType) setStreamConfig({ streamType: lane.streamType, streamUrl: lane.streamUrl }, true);
          switchTab("viewer");
        });
      });
      els.lanesList.querySelectorAll("[data-del-lane]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = String(btn.getAttribute("data-del-lane") || "").trim();
          if (!id || !confirm("確定要刪除此車道？")) return;
          state.db.collection("communities").doc(state.communityId).collection(COL_LANES).doc(id).delete()
            .then(function () { loadLanes(); })
            .catch(function (err) { alert("刪除失敗：" + (err && err.message ? err.message : "未知錯誤")); });
        });
      });
    }

    async function addLane() {
      if (!state.db) { alert("尚未連線資料庫。"); return; }
      var name = els.lnName ? String(els.lnName.value || "").trim() : "";
      if (!name) { alert("請輸入車道名稱。"); return; }
      var doc = {
        name: name,
        direction: els.lnDirection ? els.lnDirection.value : "in",
        streamType: els.lnStreamType ? els.lnStreamType.value : "local",
        streamUrl: els.lnStreamUrl ? String(els.lnStreamUrl.value || "").trim() : "",
        autoOpen: els.lnAutoOpen ? els.lnAutoOpen.value === "true" : true,
        enabled: els.lnEnabled ? els.lnEnabled.value === "true" : true,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      };
      try {
        await state.db.collection("communities").doc(state.communityId).collection(COL_LANES).add(doc);
        if (els.lnName) els.lnName.value = "";
        if (els.lnStreamUrl) els.lnStreamUrl.value = "";
        await loadLanes();
      } catch (err) {
        alert("新增車道失敗：" + (err && err.message ? err.message : "未知錯誤"));
      }
    }

    // ------- 白名單 CRUD ------------------------------------------------------
    async function loadWhitelist() {
      if (!state.db) return;
      try {
        var snap = await state.db.collection("communities").doc(state.communityId).collection(COL_WHITELIST).get();
        var list = [], map = {};
        snap.forEach(function (doc) {
          var d = doc.data() || {};
          var item = Object.assign({ id: doc.id }, d);
          list.push(item);
          if (d.keyType === "plate" && d.key) map[plateKey(d.key)] = item;
        });
        list.sort(function (a, b) {
          var ta = toDate(a.createdAt), tb = toDate(b.createdAt);
          return (tb ? tb.getTime() : 0) - (ta ? ta.getTime() : 0);
        });
        state.whitelistList = list;
        state.whitelistMap = map;
        renderWhitelist();
      } catch (err) {
        if (els.whitelistList) els.whitelistList.innerHTML = '<div class="empty-state">載入白名單失敗：' + escapeHtml(err && err.message ? err.message : "未知錯誤") + '</div>';
      }
    }

    function renderWhitelist() {
      if (!els.whitelistList) return;
      if (!state.whitelistList.length) { els.whitelistList.innerHTML = '<div class="empty-state">尚無白名單資料</div>'; return; }
      els.whitelistList.innerHTML = state.whitelistList.map(function (w) {
        var status = w.status || "active";
        var statusText = status === "active" ? "有效" : (status === "revoked" ? "已撤銷" : "已逾期");
        var keyDisplay = w.keyType === "plate" ? window.LPRCore.formatPlate(w.key) : (w.key || "—");
        var validity = w.validTo ? ("有效至 " + formatDateTime(w.validTo)) : "無期限";
        return ('<div class="list-item" data-id="' + escapeHtml(w.id) + '">' +
          '<div class="list-item-main">' +
            '<div class="list-item-plate">' + escapeHtml(keyDisplay) +
              ' <span class="status-tag ' + (status === "active" ? "active" : "revoked") + '">' + statusText + '</span></div>' +
            '<div class="list-item-meta">' + escapeHtml(ORIGIN_LABEL[w.origin] || w.origin || "—") +
              (w.unit ? " · 戶號 " + escapeHtml(w.unit) : "") + " · " + escapeHtml(validity) + '</div>' +
          '</div>' +
          '<div style="display:flex;gap:6px;">' +
            (status === "active"
              ? '<button class="cam-btn cam-btn-ghost" type="button" style="padding:0 10px;min-height:36px;" data-revoke="' + escapeHtml(w.id) + '">撤銷</button>'
              : '') +
            '<button class="cam-btn cam-btn-ghost" type="button" style="padding:0 10px;min-height:36px;" data-del-wl="' + escapeHtml(w.id) + '" aria-label="刪除白名單">' +
              '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M17 6V4a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v2"/></svg>' +
            '</button>' +
          '</div></div>');
      }).join("");
      els.whitelistList.querySelectorAll("[data-revoke]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = String(btn.getAttribute("data-revoke") || "").trim();
          if (!id || !confirm("確定要撤銷此白名單？")) return;
          state.db.collection("communities").doc(state.communityId).collection(COL_WHITELIST).doc(id)
            .update({ status: "revoked", updatedAt: firebase.firestore.FieldValue.serverTimestamp() })
            .then(function () { loadWhitelist(); })
            .catch(function (err) { alert("撤銷失敗：" + (err && err.message ? err.message : "未知錯誤")); });
        });
      });
      els.whitelistList.querySelectorAll("[data-del-wl]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var id = String(btn.getAttribute("data-del-wl") || "").trim();
          if (!id || !confirm("確定要刪除此白名單？")) return;
          state.db.collection("communities").doc(state.communityId).collection(COL_WHITELIST).doc(id).delete()
            .then(function () { loadWhitelist(); })
            .catch(function (err) { alert("刪除失敗：" + (err && err.message ? err.message : "未知錯誤")); });
        });
      });
    }

    async function addWhitelist() {
      if (!state.db) { alert("尚未連線資料庫。"); return; }
      var keyType = els.wlKeyType ? els.wlKeyType.value : "plate";
      var rawKey = els.wlKey ? String(els.wlKey.value || "").trim() : "";
      if (!rawKey) { alert("請輸入車牌或標籤號。"); return; }
      var key = keyType === "plate" ? (window.LPRCore.normalizePlate(rawKey) || rawKey.toUpperCase()) : rawKey;
      var validTo = null;
      if (els.wlValidTo && els.wlValidTo.value) {
        var t = new Date(els.wlValidTo.value).getTime();
        if (Number.isFinite(t)) validTo = t;
      }
      var doc = {
        keyType: keyType,
        key: key,
        origin: els.wlOrigin ? els.wlOrigin.value : "resident",
        refId: "",
        unit: els.wlUnit ? String(els.wlUnit.value || "").trim() : "",
        validFrom: null,
        validTo: validTo,
        status: "active",
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      };
      try {
        await state.db.collection("communities").doc(state.communityId).collection(COL_WHITELIST).add(doc);
        if (els.wlKey) els.wlKey.value = "";
        if (els.wlUnit) els.wlUnit.value = "";
        if (els.wlValidTo) els.wlValidTo.value = "";
        await loadWhitelist();
      } catch (err) {
        alert("新增白名單失敗：" + (err && err.message ? err.message : "未知錯誤"));
      }
    }

    // ------- 事件紀錄 ---------------------------------------------------------
    async function loadEvents() {
      if (!state.db) return;
      try {
        var snap = await state.db.collection("communities").doc(state.communityId).collection(COL_EVENTS)
          .orderBy("createdAt", "desc").limit(MAX_EVENTS).get();
        var list = [];
        snap.forEach(function (doc) { list.push(Object.assign({ id: doc.id }, doc.data() || {})); });
        state.events = list;
        renderEvents();
      } catch (err) {
        if (els.eventsList) els.eventsList.innerHTML = '<div class="empty-state">載入事件失敗：' + escapeHtml(err && err.message ? err.message : "未知錯誤") + '</div>';
      }
    }

    function renderEvents() {
      if (!els.eventsList) return;
      var list = state.events;
      if (state.eventFilter !== "all") list = list.filter(function (e) { return String(e.decision || "") === state.eventFilter; });
      if (!list.length) { els.eventsList.innerHTML = '<div class="empty-state">尚無事件紀錄</div>'; return; }
      els.eventsList.innerHTML = list.map(function (e) {
        var decision = String(e.decision || "pending");
        var statusText = decision === "allow" ? "放行" : (decision === "deny" ? "拒絕" : "待確認");
        var plateDisplay = e.plate ? window.LPRCore.formatPlate(e.plate) : "—";
        return ('<div class="list-item">' +
          '<div class="list-item-main">' +
            '<div class="list-item-plate">' + escapeHtml(plateDisplay) +
              ' <span class="status-tag ' + decision + '">' + statusText + '</span></div>' +
            '<div class="list-item-meta">' + escapeHtml(formatDateTime(e.createdAt)) +
              ' · ' + escapeHtml(laneName(e.laneId)) +
              ' · ' + (DIRECTION_LABEL[e.direction] || e.direction || "") +
              ' · ' + (SOURCE_LABEL[e.sourceType] || e.sourceType || "") +
              (typeof e.confidence === "number" && e.confidence ? " · " + e.confidence + "%" : "") +
            '</div>' +
          '</div></div>');
      }).join("");
    }

    // ------- 分頁 / 事件綁定 --------------------------------------------------
    function switchTab(tab) {
      var panels = { viewer: els.viewerPanel, camera: els.cameraPanel, events: els.eventsPanel, whitelist: els.whitelistPanel, lanes: els.lanesPanel };
      if (!tab || !panels[tab]) return;
      Object.keys(panels).forEach(function (k) { if (panels[k]) panels[k].classList.toggle("hidden", k !== tab); });
      // 「影像畫面」與「即時辨識」共用同一份即時影像區塊，切換時把區塊移到目前分頁的插槽
      var slot = tab === "viewer" ? els.viewerLiveSlot : (tab === "camera" ? els.cameraLiveSlot : null);
      if (slot && els.liveBlock && els.liveBlock.parentNode !== slot) slot.appendChild(els.liveBlock);
      if (tab === "viewer") { renderCamTabs(); autoSelectFirstCam(); }
      if (tab === "events") loadEvents();
      if (tab === "whitelist") loadWhitelist();
      if (tab === "lanes") loadLanes();
    }

    function bindTypeSwitch() {
      [els.typeCar, els.typeMoto].forEach(function (b) {
        if (!b) return;
        b.addEventListener("click", function () {
          state.currentType = String(b.getAttribute("data-type") || "car");
          if (els.typeCar) els.typeCar.classList.toggle("active", state.currentType === "car");
          if (els.typeMoto) els.typeMoto.classList.toggle("active", state.currentType === "moto");
        });
      });
    }

    function bindCameras() {
      if (els.btnAddCam) els.btnAddCam.addEventListener("click", function () { openCamWizard(""); });
      // 「影像畫面」分頁上方的攝影機名稱子子分頁：點選切換該台影像
      if (els.camTabs) {
        els.camTabs.addEventListener("click", function (ev) {
          var btn = ev.target && ev.target.closest ? ev.target.closest("[data-cam-tab]") : null;
          if (!btn) return;
          var id = btn.getAttribute("data-cam-tab");
          if (!id) return;
          var cam = null;
          loadCams().forEach(function (c) { if (c.id === id) cam = c; });
          if (cam) applyCam(cam);
        });
      }
      if (els.camModalClose) els.camModalClose.addEventListener("click", function () { closeCamWizard(); });
      if (els.camModalMask) els.camModalMask.addEventListener("click", function () { closeCamWizard(); });
      if (els.wzCancel) els.wzCancel.addEventListener("click", function () { closeCamWizard(); });
      if (els.wzPrev) els.wzPrev.addEventListener("click", function () { wizPrev(); });
      if (els.wzNext) els.wzNext.addEventListener("click", function () { wizNext(); });
      if (els.wzFinish) els.wzFinish.addEventListener("click", function () { wizFinish(); });
      if (els.wzCopyRtsp) els.wzCopyRtsp.addEventListener("click", function () {
        copyText(els.wzRtsp ? els.wzRtsp.value : "", function () { wizHint("已複製 RTSP 網址，可貼到 go2rtc 設定。"); });
      });
      if (els.wzCopyHls) els.wzCopyHls.addEventListener("click", function () {
        copyText(els.wzHls ? els.wzHls.value : "", function () { wizHint("已複製 HLS 網址。"); });
      });
      if (els.wzDetectIp) els.wzDetectIp.addEventListener("click", function () {
        wizHint("正在偵測本機區網 IP…");
        detectLocalIp(function (ip) {
          if (ip) {
            if (els.wzHost) els.wzHost.value = ip + ":1984";
            wizRefresh();
            wizHint("已填入本機 IP：" + ip + ":1984（若 go2rtc 執行於其他裝置，請改填該裝置 IP）。");
          } else {
            wizHint("無法自動偵測 IP。請在執行 go2rtc 的電腦開啟 PowerShell 輸入 ipconfig，取「IPv4 位址」後填入，例如 192.168.1.10:1984。");
          }
        });
      });
      if (els.wzCopyStart) els.wzCopyStart.addEventListener("click", function () {
        copyText(GO2RTC_STEPS, function () { wizHint("已複製 go2rtc 啟動步驟，可貼到記事本／PowerShell。"); });
      });
      if (els.wzTest) els.wzTest.addEventListener("click", function () {
        var v = wizVals();
        var url = buildHls(v);
        if (!url) { wizHint("請先填入 go2rtc 主機位址。"); return; }
        var host = normHost(v);
        wizHint("測試中：" + url);
        probeUrl(url, "cors").then(function (r) {
          if (r.ok) {
            if (r.status >= 200 && r.status < 400) wizHint("連線成功（HTTP " + r.status + "）：go2rtc 正常。請按「下一步」完成後套用。");
            else wizHint("go2rtc 有回應，但狀態為 HTTP " + r.status + "：請確認「go2rtc 串流名稱」與 go2rtc.yaml 的 streams 鍵名一致（或 yaml 內的 RTSP 來源可連線）。");
            return;
          }
          // CORS 或網路失敗 → 改用 no-cors 判斷主機是否可達
          probeUrl(url, "no-cors").then(function (r2) {
            if (r2.ok) {
              wizHint("主機可連線，但回應被 CORS 阻擋。go2rtc 內建會送出 Access-Control-Allow-Origin，若你經過反向代理或改埠轉發，請補上該標頭。");
            } else {
              wizHint("無法連線到 " + host + "。請①在瀏覽器新分頁開 http://" + host + "/ 看是否出現 go2rtc 頁面（連不上＝go2rtc 未啟動或 IP／防火牆問題）②確認瀏覽裝置與 go2rtc 在同網段。");
            }
          });
        });
      });
      var fields = [els.wzName, els.wzIp, els.wzPort, els.wzUser, els.wzPass, els.wzStream, els.wzHost, els.wzSrc];
      for (var i = 0; i < fields.length; i++) {
        var f = fields[i];
        if (!f) continue;
        f.addEventListener("input", function () { wizRefresh(); });
        f.addEventListener("change", function () { wizRefresh(); });
      }
      if (els.camList) {
        els.camList.addEventListener("click", function (ev) {
          var t = ev.target;
          var btn = t && t.closest ? t.closest("[data-cam-act]") : null;
          if (!btn) return;
          var item = btn.closest(".cam-item");
          var id = item ? item.getAttribute("data-cam-id") : "";
          if (!id) return;
          var act = btn.getAttribute("data-cam-act");
          if (act === "use") {
            var cam = null;
            loadCams().forEach(function (c) { if (c.id === id) cam = c; });
            if (cam) applyCam(cam);
          } else if (act === "edit") {
            openCamWizard(id);
          } else if (act === "del") {
            removeCam(id);
          }
        });
      }
    }

    function bindCameraButtons() {
      if (els.btnToggle) {
        els.btnToggle.addEventListener("click", async function () {
          if (state.cameraOn) { stopSource(); setProgress("影像已關閉。", false); }
          else { var ok = await startSource(); if (ok) warmupTesseract(); }
        });
      }
      if (els.btnFacing) els.btnFacing.addEventListener("click", function () { switchFacing(); });
      if (els.btnApplyStream) {
        els.btnApplyStream.addEventListener("click", function () { applyStreamFromUI(); });
      }
      if (els.btnCapture) {
        els.btnCapture.addEventListener("click", function () {
          if (!state.ocrWarm) warmupTesseract().then(function () { doCaptureAndRecognize(); });
          else doCaptureAndRecognize();
        });
      }
      if (els.btnAuto) {
        els.btnAuto.addEventListener("click", function () {
          if (!state.cameraOn) { setProgress("請先開啟影像再使用自動辨識。", true); return; }
          if (state.autoRec) stopAutoRec();
          else { if (!state.ocrWarm) warmupTesseract().then(function () { startAutoRec(); }); else startAutoRec(); }
        });
      }
    }

    function bindLaneControls() {
      if (els.laneSelect) els.laneSelect.addEventListener("change", function () {
        state.laneId = String(els.laneSelect.value || "");
        var lane = getActiveLane();
        if (lane && lane.streamType) setStreamConfig({ streamType: lane.streamType, streamUrl: lane.streamUrl }, true);
      });
      if (els.directionSelect) els.directionSelect.addEventListener("change", function () { state.direction = String(els.directionSelect.value || "in"); });
      if (els.manualDirection) els.manualDirection.value = state.direction;
    }

    function bindEventButtons() {
      if (els.btnConfirmEvent) els.btnConfirmEvent.addEventListener("click", function () { confirmPending(); });
      if (els.btnCancelEvent) {
        els.btnCancelEvent.addEventListener("click", function () {
          state.pending = null;
          if (els.decisionCard) els.decisionCard.classList.add("hidden");
          if (els.infoEmpty) els.infoEmpty.classList.remove("hidden");
        });
      }
      if (els.btnManualEvent) {
        els.btnManualEvent.addEventListener("click", async function () {
          var raw = els.manualPlate ? els.manualPlate.value : "";
          var plate = window.LPRCore.normalizePlate(raw);
          if (!plate) { alert("請輸入車牌號碼。"); return; }
          var dir = els.manualDirection ? els.manualDirection.value : state.direction;
          var d = decide(plate);
          var payload = buildEventPayload({ plate: plate, sourceType: "manual", decision: d.decision, entry: d.entry });
          payload.direction = dir;
          await writeEvent(payload);
          if (els.manualPlate) els.manualPlate.value = "";
          if (els.manualDirection) els.manualDirection.value = dir;
        });
      }
    }

    function bindListButtons() {
      if (els.btnReloadEvents) els.btnReloadEvents.addEventListener("click", function () { loadEvents(); });
      if (els.btnReloadWhitelist) els.btnReloadWhitelist.addEventListener("click", function () { loadWhitelist(); });
      if (els.btnReloadLanes) els.btnReloadLanes.addEventListener("click", function () { loadLanes(); });
      if (els.btnAddWhitelist) els.btnAddWhitelist.addEventListener("click", function () { addWhitelist(); });
      if (els.btnAddLane) els.btnAddLane.addEventListener("click", function () { addLane(); });
      if (els.eventFilter) {
        els.eventFilter.querySelectorAll("button").forEach(function (b) {
          b.addEventListener("click", function () {
            state.eventFilter = String(b.getAttribute("data-filter") || "all");
            els.eventFilter.querySelectorAll("button").forEach(function (x) { x.classList.toggle("active", x === b); });
            renderEvents();
          });
        });
      }
    }

    function initHintForUnsupportedMedia() {
      if (!els.hint) return;
      var hasMD = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
      if (!hasMD) els.hint.textContent = "此瀏覽器不支援本機攝影機，請改用影像串流來源或手動登錄事件";
    }

    var onVisibility = function () {
      if (document.hidden && state.cameraOn) stopAutoRec();
      else if (!document.hidden && state.cameraOn && !state.autoRec) startAutoRec();
    };
    var onBeforeUnload = function () { stopSource(false); };

    function elInit() {
      for (var i = 0; i < ROLES.length; i++) els[ROLES[i]] = root.querySelector('[data-role="' + ROLES[i] + '"]');
    }

    function init() {
      elInit();
      state.communityId = String(opts.communityId || "").trim() || resolveCommunityId();
      state.db = opts.db || initFirebase();
      bindTypeSwitch(); bindCameraButtons(); bindLaneControls(); bindEventButtons(); bindListButtons(); bindCameras();
      bindScanSec();
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("beforeunload", onBeforeUnload);
      initHintForUnsupportedMedia();
      setStreamConfig({ streamType: "local", streamUrl: "" }, true);
      updateStreamBadge();
      loadScanSec();
      hydrateCams();
      // 預設選取第一台攝影機並自動開啟影像（影像就緒後即自動掃描車牌）
      autoSelectFirstCam();

      if (state.db) {
        try {
          var fb = typeof firebase !== "undefined" ? firebase : null;
          if (fb && fb.auth) {
            var user = fb.auth().currentUser;
            if (user) state.userId = String(user.uid || "");
            state.authUnsub = fb.auth().onAuthStateChanged(function (u) {
              if (state.destroyed) return;
              state.userId = u ? String(u.uid || "") : "";
              if (u) { loadLanes(); loadWhitelist(); loadEvents(); }
            });
          }
        } catch (_e) {}
        loadLanes().then(function () { renderLaneSelect(); });
        loadWhitelist();
        loadEvents();
      } else {
        setProgress("尚未連線資料庫，事件與白名單將無法儲存。", true);
      }

      if (typeof Tesseract !== "undefined" && typeof window.LPRCore !== "undefined") {
        setTimeout(function () { if (!state.destroyed) warmupTesseract(); }, 400);
      } else {
        setProgress("OCR 引擎未載入（需連網）。仍可手動登錄事件。", true);
      }
    }

    function destroy() {
      state.destroyed = true;
      stopSource(false);
      if (state.authUnsub) { try { state.authUnsub(); } catch (_e) {} state.authUnsub = null; }
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("beforeunload", onBeforeUnload);
      try { root.parentNode && root.parentNode.removeChild(root); } catch (_e) {}
    }

    init();

    return {
      switchTab: switchTab,
      reload: function () { loadLanes(); loadWhitelist(); loadEvents(); },
      destroy: destroy,
      root: root,
    };
  }

  window.NwLaneRecognize = { mount: mount, STREAM_LABEL: STREAM_LABEL };
})();
