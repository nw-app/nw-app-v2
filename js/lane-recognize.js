/*!
 * lane-recognize.js — 車道辨識模組（可掛載元件）
 * 內容：車道車牌辨識系統
 *   流程：取得影像 → 車牌辨識（LPRCore）→ 白名單比對 → 放行/拒絕 → 寫入 access_events
 *   另含：事件紀錄、白名單管理、車道設定（CRUD）
 * 影像來源：支援 RTSP 的 IP 攝影機（如 TP-Link Tapo C230／C320WS 等）之串流（瀏覽器無法直讀 RTSP，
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
  var COL_LEARN = "lpr_learn"; // 車牌辨識學習庫：人工修正自動建檔，用於提高辨識度
  var COL_LANES = "lanes";
  var COL_CAMCFG = "lane_cameras";
  var STORAGE_COMMUNITY = "csp_active_community_v1";
  var MAX_EVENTS = 50;
  var HLS_CDN = "https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js";
  // 在地 LPR 辨識服務（自架 PaddleOCR）：可選；未設定時使用瀏覽器內建 OCR
  var LPR_SERVICE_TIMEOUT_MS = 12000;
  var LPR_SERVICE_COOLDOWN_MS = 60000; // 服務連線失敗後的冷卻時間，期間直接回退內建 OCR
  // 預設的 go2rtc 串流名稱（僅為欄位預設值，可自行修改；須與 go2rtc.yaml 的 streams 鍵名一致）
  var DEFAULT_STREAM_NAME = "camera1";
  var GO2RTC_STEPS =
    "【go2rtc 安裝與啟動步驟（Windows）】\n" +
    "1. 於專案資料夾 tools\\go2rtc 內雙擊 start-go2rtc.bat（首次會自動下載 go2rtc.exe）。\n" +
    "   若自動下載失敗，手動下載後解壓到同一資料夾：\n" +
    "   https://github.com/AlexxIT/go2rtc/releases/latest/download/go2rtc_win64.zip\n" +
    "2. 確認同資料夾的 go2rtc.yaml 內容（可由本頁「複製 go2rtc.yaml」產生後覆蓋）：\n" +
    "   streams:\n" +
    "     " + DEFAULT_STREAM_NAME + ": rtsp://相機帳號:相機密碼@攝影機IP:554/stream1\n" +
    "   api:\n" +
    "     listen: \":1984\"\n" +
    "     origin: \"*\"   # 必填！否則瀏覽器因 CORS 無法讀取影像做辨識\n" +
    "3. 啟動後瀏覽器開 http://localhost:1984 可查看狀態；關閉該視窗即停止。\n" +
    "4. 查本機 IP：命令列輸入 ipconfig，找「IPv4 位址」，填入表單的 go2rtc 主機欄，例如 192.168.1.10:1984。\n" +
    "詳細說明請見 tools\\go2rtc\\說明.txt。";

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

        // 左：攝影機預覽畫面
        '<div class="lpr-live-col">' +
          '<div class="lpr-col-title">攝影機預覽畫面</div>' +
          '<div class="camera-wrap" data-role="cameraWrap">' +
            '<video data-role="video" autoplay playsinline muted></video>' +
            '<img data-role="streamImg" class="hidden" alt="即時影像" />' +
            '<canvas data-role="canvas" class="hidden"></canvas>' +
            '<div class="camera-placeholder" data-role="placeholder">' +
              '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />' +
                '<circle cx="12" cy="13" r="4" />' +
              '</svg>' +
              '<div data-role="hint">請於上方選擇攝影機（預設第一台）；若尚無攝影機，請先新增 RTSP 來源</div>' +
            '</div>' +
            '<div class="scan-overlay hidden" data-role="scan">' +
              '<div class="scan-box"><div class="scan-line"></div></div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        // 中：有車牌進入畫面時自動裁切的車牌影像
        '<div class="lpr-live-col">' +
          '<div class="lpr-col-title">車牌影像</div>' +
          '<div class="lpr-shot-wrap">' +
            '<img data-role="capturedImg" class="hidden" alt="擷取畫面" />' +
            '<div class="lpr-col-empty" data-role="shotEmpty">偵測到車牌時自動拍照</div>' +
          '</div>' +
        '</div>' +

        // 右：車牌影像的自動 OCR 分析結果
        '<div class="lpr-live-col">' +
          '<div class="lpr-col-title">自動OCR分析</div>' +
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
              '<div class="plate-learn-hint" data-role="learnHint"></div>' +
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
            '<input data-role="streamUrl" type="text" autocomplete="off" placeholder="例如 http://192.168.1.10:1984/api/stream.m3u8?src=camera1" />' +
          '</div>' +
          '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnApplyStream" style="min-height:44px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>' +
            '<span>套用並儲存</span>' +
          '</button>' +
        '</div>' +
        '<div class="stream-help">' +
          '建議：於相機 App（如 Tapo App）建立「相機帳號」取得 RTSP 網址 ' +
          '<code>rtsp://帳號:密碼@攝影機IP:554/stream1</code>，' +
          '再以 <b>go2rtc</b>（或 MediaMTX / ffmpeg）轉為 HLS／快照後填入上方網址。' +
          '例如 go2rtc：HLS <code>http://主機:1984/api/stream.m3u8?src=camera1</code>、' +
          '快照 <code>http://主機:1984/api/frame.jpeg?src=camera1</code>。' +
          '跨來源影像需該服務回應 CORS 標頭，否則瀏覽器無法擷取畫面做辨識。' +
        '</div>' +
      '</div>' +

      '<div data-role="scanSection">' +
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
        '<div class="field-grid two" style="margin-top:10px;">' +
          '<div>' +
            '<label for="lprSvc">在地 LPR 辨識服務位址（高辨識引擎）</label>' +
            '<input data-role="lprSvc" id="lprSvc" type="text" autocomplete="off" placeholder="http://127.0.0.1:8099" />' +
          '</div>' +
          '<div style="display:flex;align-items:flex-end;">' +
            '<button class="cam-btn cam-btn-secondary" type="button" data-role="lprSvcTest" style="min-height:44px;padding:0 14px;width:100%;">測試連線</button>' +
          '</div>' +
        '</div>' +
        '<div class="stream-help">留空＝停用並改用瀏覽器內建 OCR。填入在地服務位址後，辨識將優先交由該服務（fast-plate-ocr 車牌專用模型，準確度較高）；服務未啟動或逾時時自動回退內建 OCR。安裝：於專案 <code>tools\\lpr-service</code> 雙擊 <code>start-lpr.bat</code>。</div>' +
      '</div>' +
      '</div>' +

      // 「辨識調校」區塊：影像增強／閥值滑桿／送入 AI 之影像預覽／測試辨識／套用至自動掃描
      '<div data-role="tuneSection">' +
      '<div class="pv-section-label">辨識調校</div>' +
      '<div class="parcel-item" style="display:block;">' +
        '<div class="tune-checks">' +
          '<label class="tune-check"><input type="checkbox" data-role="tuneGray" /> <span>影像增強（灰階）</span></label>' +
          '<label class="tune-check"><input type="checkbox" data-role="tuneContrast" /> <span>對比強化</span></label>' +
          '<label class="tune-check"><input type="checkbox" data-role="tuneBinarize" /> <span>黑白二值化</span></label>' +
          '<label class="tune-check"><input type="checkbox" data-role="tuneInvert" /> <span>反色（黑底白字）</span></label>' +
        '</div>' +
        '<div class="tune-slider-row">' +
          '<label for="lprTuneThreshold">閥值（Threshold）</label>' +
          '<input data-role="tuneThreshold" id="lprTuneThreshold" type="range" min="0" max="255" step="1" value="60" />' +
          '<span class="tune-slider-val" data-role="tuneThresholdVal">60</span>' +
        '</div>' +
        '<div class="tune-grid">' +
          '<div class="tune-preview-wrap">' +
            '<div class="tune-preview-title">送入 AI 之影像預覽</div>' +
            '<div class="tune-preview-box">' +
              '<img data-role="tunePreview" class="hidden" alt="前處理預覽" />' +
              '<div class="tune-preview-empty" data-role="tunePreviewEmpty">尚未取得影像，請先開啟攝影機或按「測試辨識」</div>' +
            '</div>' +
          '</div>' +
          '<div class="tune-actions">' +
            '<button class="cam-btn cam-btn-secondary" type="button" data-role="tuneTest"><span>測試辨識</span></button>' +
            '<button class="cam-btn cam-btn-primary" type="button" data-role="tuneApply"><span>套用至自動掃描</span></button>' +
            '<button class="cam-btn cam-btn-secondary" type="button" data-role="tuneReset"><span>重設</span></button>' +
            '<div class="tune-status" data-role="tuneStatus"></div>' +
          '</div>' +
        '</div>' +
        '<div class="stream-help">拖曳上方參數時，「送入 AI 之影像預覽」會即時顯示前處理後的影像；調到車牌文字呈純黑、背景呈純白後，按「測試辨識」確認，再按「套用至自動掃描」套用到每 N 秒的自動辨識。</div>' +
      '</div>' +
      '</div>' +

      '<div data-role="cameraSection">' +
      '<div class="pv-section-label">攝影機（RTSP 來源）</div>' +
      '<div class="stream-help" style="margin-top:0;">填入攝影機 IP、相機帳號密碼與 go2rtc 主機，按「新增攝影機」即可加入下方清單管理。支援 TP-Link Tapo 系列多數機型（C200／C210／C220／C230／C310／C320WS／C325WB／C500 等）及一般支援 RTSP 的 IP 攝影機；瀏覽器無法直讀 RTSP，需先以 <b>go2rtc</b> 轉為 HLS（同一台電腦可同時轉發多台）。</div>' +
      '<div class="lane-toolbar" style="margin-top:10px;">' +
        '<button class="cam-btn cam-btn-primary" type="button" data-role="camAddBtn" style="min-height:40px;padding:0 16px;">' +
          '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
          '<span>新增攝影機</span>' +
        '</button>' +
      '</div>' +
      // 新增／編輯攝影機表單（彈跳視窗；由「新增攝影機」或清單「編輯」開啟）
      '<div class="lpr-modal-mask hidden" data-role="camModalMask">' +
        '<div class="lpr-modal" role="dialog" aria-modal="true" aria-label="攝影機設定">' +
          '<div class="lpr-modal-hd">' +
            '<div class="lpr-modal-title" data-role="camFormTitle">新增攝影機</div>' +
            '<button class="lpr-modal-x" type="button" data-role="camModalClose" aria-label="關閉">' +
              '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="lpr-modal-bd">' +
        '<div class="field-grid two">' +
          '<div><label for="cfName">攝影機名稱（選填）</label><input data-role="cfName" id="cfName" type="text" maxlength="30" autocomplete="off" placeholder="例如：大門入口" /></div>' +
          '<div><label for="cfIp">攝影機 IP</label><input data-role="cfIp" id="cfIp" type="text" autocomplete="off" placeholder="例如 192.168.1.50" /></div>' +
        '</div>' +
        '<div class="lpr-scan">' +
          '<button class="cam-btn cam-btn-secondary" type="button" data-role="cfScan" style="min-height:40px;padding:0 14px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>' +
            '<span>自動偵測區網攝影機 IP</span>' +
          '</button>' +
          '<div class="lpr-scan-panel hidden" data-role="cfScanWrap">' +
            '<div class="stream-help" style="margin-top:8px;">以本機工具掃描（瀏覽器無法掃描區網）：<br>' +
              '① 在專案 <code>tools\\go2rtc</code> 資料夾雙擊 <code>scan-cameras.bat</code>；<br>' +
              '② 把掃描視窗的結果整段貼到下方，按「解析並排除已設定」；<br>' +
              '③ 點選出現的 IP 即會填入上方「攝影機 IP」。' +
            '</div>' +
            '<textarea class="lpr-scan-input" data-role="cfScanInput" rows="4" spellcheck="false" placeholder="貼上掃描結果，例如：&#10;192.168.0.102 埠：554, 2020, 443&#10;192.168.0.104 埠：554, 2020"></textarea>' +
            '<div class="lane-toolbar" style="margin:8px 0 0;">' +
              '<button class="cam-btn cam-btn-primary" type="button" data-role="cfScanParse" style="min-height:38px;padding:0 14px;">解析並排除已設定</button>' +
              '<button class="cam-btn cam-btn-ghost" type="button" data-role="cfScanClear" style="min-height:38px;padding:0 12px;">清除</button>' +
            '</div>' +
            '<div class="lpr-scan-result" data-role="cfScanResult"></div>' +
          '</div>' +
        '</div>' +
        '<div class="field-grid two">' +
          '<div><label for="cfPort">RTSP 連接埠</label><input data-role="cfPort" id="cfPort" type="text" autocomplete="off" value="554" placeholder="554" /></div>' +
          '<div><label for="cfStream">串流</label><select data-role="cfStream" id="cfStream"><option value="stream1">stream1（高畫質）</option><option value="stream2">stream2（低畫質）</option></select></div>' +
        '</div>' +
        '<div class="field-grid two">' +
          '<div><label for="cfUser">相機帳號</label><input data-role="cfUser" id="cfUser" type="text" autocomplete="off" placeholder="於相機 App（如 Tapo App）建立的相機帳號" /></div>' +
          '<div><label for="cfPass">相機密碼</label><input data-role="cfPass" id="cfPass" type="password" autocomplete="new-password" placeholder="相機帳號的密碼" /></div>' +
        '</div>' +
        '<div class="field-grid two">' +
          '<div><label for="cfHost">go2rtc 主機位址</label><input data-role="cfHost" id="cfHost" type="text" autocomplete="off" placeholder="例如 192.168.1.10:1984" /></div>' +
          '<div><label for="cfSrc">go2rtc 串流名稱</label><input data-role="cfSrc" id="cfSrc" type="text" list="lprCfSrcList" autocomplete="off" value="' + DEFAULT_STREAM_NAME + '" placeholder="' + DEFAULT_STREAM_NAME + '" /><datalist id="lprCfSrcList" data-role="cfSrcList"></datalist></div>' +
        '</div>' +
        '<div class="stream-help">「go2rtc 串流名稱」須與 go2rtc.yaml 內 <code>streams:</code> 的鍵名一致；下方「go2rtc 設定檔」會依清單自動產生。</div>' +
        '<div class="lane-toolbar" style="margin-top:10px;">' +
          '<button class="cam-btn cam-btn-secondary" type="button" data-role="cfDetect" style="min-height:40px;padding:0 14px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>' +
            '<span>偵測本機 IP</span>' +
          '</button>' +
          '<button class="cam-btn cam-btn-secondary" type="button" data-role="cfTest" style="min-height:40px;padding:0 14px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>' +
            '<span>測試連線</span>' +
          '</button>' +
          '<button class="cam-btn cam-btn-primary" type="button" data-role="cfSave" style="min-height:40px;padding:0 16px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
            '<span data-role="cfSaveLabel">新增攝影機</span>' +
          '</button>' +
          '<button class="cam-btn cam-btn-ghost hidden" type="button" data-role="cfCancel" style="min-height:40px;padding:0 14px;">取消編輯</button>' +
        '</div>' +
        '<div class="lpr-wz-hint" data-role="cfHint"></div>' +
        '<div class="lpr-review" data-role="cfUrls">' +
          '<div><label>RTSP 網址（複製後貼到 go2rtc 設定）</label><div class="lpr-copy-row"><input data-role="cfRtsp" type="text" readonly /><button class="cam-btn cam-btn-secondary" type="button" data-role="cfCopyRtsp">複製</button></div></div>' +
          '<div><label>HLS 網址（瀏覽器可直接播放）</label><div class="lpr-copy-row"><input data-role="cfHls" type="text" readonly /><button class="cam-btn cam-btn-secondary" type="button" data-role="cfCopyHls">複製</button></div></div>' +
        '</div>' +
        '<div class="lpr-wz-preview hidden" data-role="cfPreviewWrap">' +
          '<div class="pv-section-label">畫面預覽</div>' +
          '<img data-role="cfPreview" alt="攝影機畫面預覽" class="hidden" />' +
          '<div class="lpr-wz-preview-hint" data-role="cfPreviewHint"></div>' +
        '</div>' +
        '</div>' +   // 關閉 lpr-modal-bd
      '</div>' +     // 關閉 lpr-modal
      '</div>' +     // 關閉 lpr-modal-mask
      '<div class="pv-section-label">攝影機列表</div>' +
      '<div data-role="camList"></div>' +

      '<div class="pv-section-label">go2rtc 設定檔（可同時轉發多台攝影機）</div>' +
      '<div class="lane-toolbar" style="margin-top:10px;">' +
        '<button class="cam-btn cam-btn-secondary" type="button" data-role="go2rtcCfgBtn" style="min-height:40px;padding:0 14px;">' +
          '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
          '<span>查看／複製 go2rtc 設定檔</span>' +
        '</button>' +
      '</div>' +
      // go2rtc 設定檔（彈跳視窗；由上方按鈕開啟）
      '<div class="lpr-modal-mask hidden" data-role="go2rtcCfgMask">' +
        '<div class="lpr-modal" role="dialog" aria-modal="true" aria-label="go2rtc 設定檔">' +
          '<div class="lpr-modal-hd">' +
            '<div class="lpr-modal-title">go2rtc 設定檔</div>' +
            '<button class="lpr-modal-x" type="button" data-role="go2rtcCfgClose" aria-label="關閉">' +
              '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="lpr-modal-bd">' +
        '<div class="stream-help" style="margin-top:0;">在專案 <code>tools\\go2rtc</code> 資料夾內雙擊 <code>start-go2rtc.bat</code> 即可啟動（首次會自動下載 go2rtc.exe）。下方內容會依攝影機清單自動產生，按「複製 go2rtc.yaml」後覆蓋同資料夾的 <code>go2rtc.yaml</code> 再重新啟動即可。</div>' +
        '<textarea class="lpr-yaml" data-role="camYaml" readonly rows="10" spellcheck="false"></textarea>' +
        '<div class="lane-toolbar" style="margin:8px 0 0;">' +
          '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnCopyCamYaml" style="min-height:40px;padding:0 14px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
            '<span>複製 go2rtc.yaml</span>' +
          '</button>' +
          '<button class="cam-btn cam-btn-ghost" type="button" data-role="btnCopyGo2rtcSteps" style="min-height:40px;padding:0 14px;">' +
            '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>' +
            '<span>複製啟動步驟</span>' +
          '</button>' +
        '</div>' +
        '<div class="stream-help">同一台電腦只需啟動<b>一個</b> go2rtc；每台攝影機在 <code>streams:</code> 下各有一個鍵名（即表單中的「go2rtc 串流名稱」），瀏覽器再以 HLS／快照網址讀取。</div>' +
          '</div>' +   // 關閉 lpr-modal-bd
        '</div>' +     // 關閉 lpr-modal
      '</div>' +       // 關閉 lpr-modal-mask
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
        '<button class="cam-btn cam-btn-secondary" type="button" data-role="btnExportEvents" style="min-height:40px;padding:0 14px;">' +
          '<svg viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" style="width:18px;height:18px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>' +
          '<span>匯出 CSV</span>' +
        '</button>' +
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

    // 「車道設定」分頁：管理攝影機（RTSP 來源）。攝影機區塊於 mount() 時移入此分頁。
    '<div class="parcel-list hidden" data-role="lanesPanel"></div>';

  var ROLES = [
    "viewerPanel", "cameraPanel", "eventsPanel", "whitelistPanel", "lanesPanel",
    "camTabs",
    "liveBlock", "viewerLiveSlot", "cameraLiveSlot",
    "video", "streamImg", "canvas", "capturedImg", "cameraWrap", "placeholder", "hint", "scan",
    "shotEmpty", "infoEmpty",
    "streamMode", "streamUrl", "btnApplyStream", "streamBadge",
    "cameraSection", "camList", "camYaml", "btnCopyCamYaml", "btnCopyGo2rtcSteps",
    "go2rtcCfgBtn", "go2rtcCfgMask", "go2rtcCfgClose",
    "camAddBtn", "camModalMask", "camModalClose",
    "camFormTitle", "cfName", "cfIp", "cfPort", "cfUser", "cfPass", "cfStream", "cfHost",
    "cfSrc", "cfSrcList", "cfDetect", "cfTest", "cfSave", "cfSaveLabel", "cfCancel", "cfHint",
    "cfScan", "cfScanWrap", "cfScanInput", "cfScanParse", "cfScanClear", "cfScanResult",
    "cfUrls", "cfRtsp", "cfCopyRtsp", "cfHls", "cfCopyHls", "cfPreviewWrap", "cfPreview", "cfPreviewHint",
    "progress", "scanSec", "lprSvc", "lprSvcTest",
    "scanSection", "tuneSection", "tuneGray", "tuneContrast", "tuneBinarize", "tuneInvert",
    "tuneThreshold", "tuneThresholdVal", "tunePreview", "tunePreviewEmpty", "tuneTest", "tuneApply", "tuneReset", "tuneStatus",
    "decisionCard", "resultBadge", "plateDisplay", "plateInput", "learnHint", "decisionStatus", "decisionMeta",
    "btnConfirmEvent", "btnCancelEvent",
    "laneSelect", "directionSelect", "manualType", "manualPlate", "manualDirection", "btnManualEvent",
    "eventsList", "eventFilter", "btnReloadEvents", "btnExportEvents",
    "whitelistList", "btnReloadWhitelist", "wlKeyType", "wlOrigin", "wlKey", "wlUnit", "wlValidTo", "btnAddWhitelist",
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

    // 可選擇只保留部分分頁（例如後台僅需「車道預覽」＋「車道設定」）。
    // opts.tabs 未指定時＝全部保留（獨立頁 lane-recognize.html 行為不變）。
    var tabsAllowed = Array.isArray(opts.tabs) && opts.tabs.length ? opts.tabs.map(String) : null;
    var TAB_ROLE = { viewer: "viewerPanel", camera: "cameraPanel", events: "eventsPanel", whitelist: "whitelistPanel", lanes: "lanesPanel" };
    function panelEnabled(tab) { return !tabsAllowed || tabsAllowed.indexOf(tab) >= 0; }
    // 「攝影機（RTSP 來源）」區塊統一搬進「車道設定」分頁管理（需在移除停用分頁前先取出）。
    var camSec = root.querySelector('[data-role="cameraSection"]');
    if (tabsAllowed) {
      Object.keys(TAB_ROLE).forEach(function (k) {
        if (tabsAllowed.indexOf(k) >= 0) return;
        var p = root.querySelector('[data-role="' + TAB_ROLE[k] + '"]');
        if (p && p.parentNode) p.parentNode.removeChild(p);
      });
    }
    var lanesPanelEl = root.querySelector('[data-role="lanesPanel"]');
    if (camSec && lanesPanelEl) lanesPanelEl.insertBefore(camSec, lanesPanelEl.firstChild);
    // 「車牌掃描設定」與「辨識調校」也統一搬到「車道設定」分頁（順序：攝影機→掃描設定→辨識調校）。
    // 後台僅掛載 viewer/lanes 分頁時，這三段設定才不會因 cameraPanel 被移除而消失。
    var scanSec = root.querySelector('[data-role="scanSection"]');
    var tuneSec = root.querySelector('[data-role="tuneSection"]');
    if (lanesPanelEl) {
      if (scanSec) lanesPanelEl.appendChild(scanSec);
      if (tuneSec) lanesPanelEl.appendChild(tuneSec);
    }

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
      learnMap: {},   // 學習庫（人工修正建檔）：plateKey -> { plate, count, corrections }
      learnList: [],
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
      lprService: "",   // 在地 LPR 辨識服務位址（空字串＝停用，改用內建 OCR）
      lprSvcCooldownUntil: 0, // 服務連線失敗後的冷卻截止時間，避免每次掃描都久候逾時
      // 「辨識調校」參數：套用至自動掃描；未啟用時辨識行為與原本相同
      tune: { grayscale: false, contrast: 1, binarize: false, invert: false, threshold: 60 },
      tuneApplied: false,   // 是否已「套用至自動掃描」
      tunePreviewTimer: null,
      tunePreviewSeq: 0,    // 預覽請求序號，避免非同步回應覆蓋較新結果
      tuneLastSource: "",   // 最近一次用於預覽/測試的原始影像 dataURL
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

    // ------- 攝影機清單＋單頁表單（新增／編輯共用） -----------------------------
    //   以 Firestore 為主要來源（communities/{cid}/lane_cameras/config），跨裝置同步；
    //   另存 localStorage 作為離線快取：lpr_lane_cam_{communityId}
    //   陣列元素：{ id, name, ip, port, user, pass, stream, host, src }
    var cfEditId = "";       // 目前表單正在編輯的攝影機 id（空字串＝新增模式）
    var cfLastHost = "";     // 記住最近使用的 go2rtc 主機，新增下一台時帶入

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
      // 表單的 go2rtc 主機沿用既有攝影機設定，方便新增同主機的其他攝影機
      if (els.cfHost) {
        for (var i = 0; i < state.cams.length; i++) {
          if (state.cams[i] && state.cams[i].host) { cfLastHost = String(state.cams[i].host).trim(); break; }
        }
        if (!cfEditId && !String(els.cfHost.value || "").trim()) els.cfHost.value = cfLastHost;
      }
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
      return n || DEFAULT_STREAM_NAME;
    }
    function buildHls(v) {
      var host = normHost(v);
      return host ? ("http://" + host + "/api/stream.m3u8?src=" + encodeURIComponent(streamName(v))) : "";
    }
    function buildSnap(v) {
      var host = normHost(v);
      return host ? ("http://" + host + "/api/frame.jpeg?src=" + encodeURIComponent(streamName(v))) : "";
    }
    // 產生不重複的 go2rtc 串流名稱（新增攝影機未自訂名稱時使用，讓多台攝影機各有鍵名）
    function nextStreamName() {
      var used = {};
      loadCams().forEach(function (c) { if (c && c.src) used[String(c.src).trim()] = true; });
      var i = 1;
      while (used["camera" + i]) i += 1;
      return "camera" + i;
    }
    // 依目前所有攝影機產生 go2rtc.yaml 內容（同一台 go2rtc 可同時轉發多台攝影機）
    function buildGo2rtcYaml() {
      var cams = loadCams();
      var used = {};
      var lines = ["streams:"];
      if (!cams.length) lines.push("  " + DEFAULT_STREAM_NAME + ": rtsp://帳號:密碼@攝影機IP:554/stream1");
      cams.forEach(function (c, i) {
        var base = String((c && c.src) || "").trim() || ("camera" + (i + 1));
        base = base.replace(/[^A-Za-z0-9_.-]/g, "_") || ("camera" + (i + 1));
        var name = base, k = 2;
        while (used[name]) { name = base + "_" + k; k += 1; }
        used[name] = true;
        var rtsp = buildRtsp(c);
        if (rtsp) lines.push("  " + name + ": " + rtsp);
        else lines.push("  # " + name + ": rtsp://帳號:密碼@攝影機IP:554/stream1   # 請補齊 IP／帳號");
      });
      lines.push("api:");
      lines.push('  listen: ":1984"');
      lines.push('  origin: "*"   # 必填，否則瀏覽器因 CORS 無法讀取影像做辨識');
      return lines.join("\n") + "\n";
    }
    function renderCamYaml() {
      if (els.camYaml) els.camYaml.value = buildGo2rtcYaml();
    }

    // 讀取表單欄位值（新增與編輯共用）
    function cfVals() {
      return {
        name: els.cfName ? String(els.cfName.value || "").trim() : "",
        ip: els.cfIp ? String(els.cfIp.value || "").trim() : "",
        port: els.cfPort ? String(els.cfPort.value || "").trim() : "554",
        user: els.cfUser ? String(els.cfUser.value || "").trim() : "",
        pass: els.cfPass ? String(els.cfPass.value || "") : "",
        stream: els.cfStream ? String(els.cfStream.value || "stream1") : "stream1",
        host: els.cfHost ? String(els.cfHost.value || "").trim() : "",
        src: els.cfSrc ? String(els.cfSrc.value || "").trim() : "",
      };
    }
    function cfHint(msg) { if (els.cfHint) els.cfHint.textContent = String(msg || ""); }

    // ---- 區網攝影機掃描結果匯入 ----
    // 解析貼上的掃描結果（取出所有 IPv4），排除清單中已設定的 IP，列出可點選的候選。
    function cfScanParse() {
      var raw = els.cfScanInput ? String(els.cfScanInput.value || "") : "";
      var found = [], seen = {};
      var re = /\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/g;
      var m;
      while ((m = re.exec(raw)) !== null) {
        var ip = m[1];
        var ok = ip.split(".").every(function (p) { var n = parseInt(p, 10); return n >= 0 && n <= 255; });
        if (!ok) continue;
        if (/^(0\.|127\.|169\.254\.)/.test(ip)) continue;   // 略過 loopback／APIPA
        if (seen[ip]) continue;
        seen[ip] = true;
        found.push(ip);
      }
      // 排除「已設定的攝影機 IP」（清單中所有攝影機）
      var used = {};
      loadCams().forEach(function (c) { if (c && c.ip) used[String(c.ip).trim()] = true; });
      var excluded = 0;
      var candidates = found.filter(function (ip) { if (used[ip]) { excluded += 1; return false; } return true; });
      renderScanResult(candidates, found.length, excluded);
    }
    function renderScanResult(candidates, total, excluded) {
      if (!els.cfScanResult) return;
      if (!total) {
        els.cfScanResult.innerHTML = '<div class="stream-help" style="margin-top:8px;">沒有解析到任何 IP，請貼上掃描工具（scan-cameras.bat）輸出的內容。</div>';
        return;
      }
      if (!candidates.length) {
        els.cfScanResult.innerHTML = '<div class="stream-help" style="margin-top:8px;">解析到 ' + total + ' 個 IP，但都已設定過（已排除 ' + excluded + ' 個），沒有可新增的攝影機。</div>';
        return;
      }
      els.cfScanResult.innerHTML =
        '<div class="stream-help" style="margin-top:8px;">找到 ' + candidates.length + ' 個可新增的 IP' +
        (excluded ? '（已排除 ' + excluded + ' 個已設定）' : '') + '，點選即填入「攝影機 IP」：</div>' +
        '<div class="lpr-scan-chips">' +
        candidates.map(function (ip) {
          return '<button type="button" class="cam-btn cam-btn-secondary lpr-scan-chip" data-scan-ip="' + escapeHtml(ip) + '">' + escapeHtml(ip) + '</button>';
        }).join("") +
        '</div>';
    }
    function cfScanClear() {
      if (els.cfScanInput) els.cfScanInput.value = "";
      if (els.cfScanResult) els.cfScanResult.innerHTML = "";
    }

    var cfPreviewTimer = null;
    // 顯示畫面預覽：輪詢 JPEG 快照（每秒更新）；連續失敗逾時則顯示原因
    function cfPreviewStart(v) {
      var img = els.cfPreview;
      if (!img) return;
      var snap = buildSnap(v);
      if (!snap) return;
      var sep = snap.indexOf("?") >= 0 ? "&" : "?";
      cfPreviewStop();
      if (els.cfPreviewWrap) els.cfPreviewWrap.classList.remove("hidden");
      img.classList.remove("hidden");
      if (els.cfPreviewHint) els.cfPreviewHint.textContent = "載入中…（首次連線相機可能需要數秒）";
      var start = Date.now();
      var got = false;
      img.onload = function () {
        got = true;
        img.classList.remove("hidden");
        if (els.cfPreviewHint) els.cfPreviewHint.textContent = "即時預覽（每秒更新）";
      };
      img.onerror = function () {
        if (got || Date.now() - start <= 20000) return;
        if (cfPreviewTimer) { clearInterval(cfPreviewTimer); cfPreviewTimer = null; }
        img.classList.add("hidden");
        if (els.cfPreviewHint) els.cfPreviewHint.textContent = "目前無法取得畫面：請確認相機 IP／帳密與來源，並查看 go2rtc 視窗訊息（例如 wrong user/pass、i/o timeout）。";
      };
      var load = function () { img.src = snap + sep + "_t=" + Date.now(); };
      load();
      cfPreviewTimer = setInterval(load, 1000);
    }
    function cfPreviewStop() {
      if (cfPreviewTimer) { clearInterval(cfPreviewTimer); cfPreviewTimer = null; }
      var img = els.cfPreview;
      if (img) { img.onload = null; img.onerror = null; img.removeAttribute("src"); img.classList.add("hidden"); }
      if (els.cfPreviewHint) els.cfPreviewHint.textContent = "";
      if (els.cfPreviewWrap) els.cfPreviewWrap.classList.add("hidden");
    }
    // 依表單內容即時更新下方產生的 RTSP／HLS 網址
    function cfRefresh() {
      var v = cfVals();
      if (els.cfRtsp) els.cfRtsp.value = buildRtsp(v);
      if (els.cfHls) els.cfHls.value = buildHls(v);
    }
    // 開啟／關閉「新增攝影機」彈跳視窗
    function cfOpenModal() {
      if (!els.camModalMask) return;
      els.camModalMask.classList.remove("hidden");
      if (els.cfName) { try { els.cfName.focus(); } catch (_e) {} }
    }
    function cfCloseModal() {
      if (els.camModalMask) els.camModalMask.classList.add("hidden");
      cfPreviewStop();
    }
    // 清空表單回到「新增」狀態（go2rtc 主機沿用上次輸入值，方便連續新增多台）
    function cfResetForm() {
      cfEditId = "";
      if (els.camFormTitle) els.camFormTitle.textContent = "新增攝影機";
      if (els.cfName) els.cfName.value = "";
      if (els.cfIp) els.cfIp.value = "";
      if (els.cfPort) els.cfPort.value = "554";
      if (els.cfUser) els.cfUser.value = "";
      if (els.cfPass) els.cfPass.value = "";
      if (els.cfStream) els.cfStream.value = "stream1";
      if (els.cfHost) els.cfHost.value = cfLastHost;
      if (els.cfSrc) els.cfSrc.value = nextStreamName();
      if (els.cfSaveLabel) els.cfSaveLabel.textContent = "新增攝影機";
      if (els.cfCancel) els.cfCancel.classList.add("hidden");
      cfCloseModal();
      cfHint("");
      cfRefresh();
    }
    // 將某台攝影機載入表單（編輯模式）
    function cfEditCam(id) {
      var cam = null;
      loadCams().forEach(function (c) { if (c.id === id) cam = c; });
      if (!cam) return;
      cfEditId = id;
      if (els.camFormTitle) els.camFormTitle.textContent = "編輯攝影機";
      if (els.cfName) els.cfName.value = cam.name || "";
      if (els.cfIp) els.cfIp.value = cam.ip || "";
      if (els.cfPort) els.cfPort.value = cam.port || "554";
      if (els.cfUser) els.cfUser.value = cam.user || "";
      if (els.cfPass) els.cfPass.value = cam.pass || "";
      if (els.cfStream) els.cfStream.value = cam.stream || "stream1";
      if (els.cfHost) els.cfHost.value = cam.host || cfLastHost;
      if (els.cfSrc) els.cfSrc.value = cam.src || nextStreamName();
      if (els.cfSaveLabel) els.cfSaveLabel.textContent = "儲存變更";
      if (els.cfCancel) els.cfCancel.classList.remove("hidden");
      cfPreviewStop();
      refreshStreamOptions();
      cfHint("正在編輯「" + (cam.name || cam.ip || "攝影機") + "」，修改後按「儲存變更」。");
      cfRefresh();
      cfOpenModal();
    }
    // 儲存表單內容（新增或更新），並更新攝影機列表
    function cfSaveCam() {
      var v = cfVals();
      if (!v.ip) { cfHint("請先輸入攝影機 IP（例如 192.168.1.50）。"); return; }
      if (!v.user) { cfHint("請輸入相機帳號（於相機 App 建立的「相機帳號」）。"); return; }
      var isNew = !cfEditId;
      var list = loadCams();
      var id = cfEditId || genCamId();
      var record = { id: id, name: v.name, ip: v.ip, port: v.port || "554", user: v.user, pass: v.pass, stream: v.stream || "stream1", host: v.host, src: v.src || nextStreamName() };
      var found = false;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) { list[i] = record; found = true; }
      if (!found) list.push(record);
      saveCams(list);
      cfLastHost = v.host;
      var wasActive = state.activeCamId === record.id;
      var onlyOne = isNew && loadCams().length === 1;
      renderCamList();
      cfResetForm();
      cfHint("已儲存攝影機「" + (record.name || record.ip) + "」。");
      // 有「車道預覽」分頁時：第一台新增的攝影機自動套用；正在使用中的攝影機修改後也重新套用。
      if (panelEnabled("viewer") && onlyOne) applyCam(record);
      else if (wasActive) applyCam(record);
    }
    // 測試連線：先確認 go2rtc 主機與串流名稱，再實際取得一張畫面
    function cfTestConn() {
      var v = cfVals();
      var url = buildHls(v);
      if (!url) { cfHint("請先填入 go2rtc 主機位址。"); return; }
      var host = normHost(v);
      var name = streamName(v);
      cfHint("測試中：" + url);
      cfPreviewStop();
      fetchGo2rtcStreams(v.host).then(function (names) {
        var hostReachable = !!names;
        if (names && names.length === 0) {
          cfHint("go2rtc 有回應，但沒有任何串流。請確認啟動時有載入 go2rtc.yaml（用 -config 指向該檔），或先在 go2rtc 網頁新增來源後再試。");
          return;
        }
        if (names && names.indexOf(name) < 0) {
          cfHint("go2rtc 找不到串流「" + name + "」。目前可用：" + names.join("、") + "。請將「go2rtc 串流名稱」改成其中之一（或於 go2rtc.yaml 新增後重啟）。");
          return;
        }
        if (!hostReachable) {
          probeUrl(url, "no-cors", 8000).then(function (r2) {
            if (r2.ok) {
              cfHint("主機可連線，但回應被 CORS 阻擋。go2rtc 內建會送出 Access-Control-Allow-Origin，若你經過反向代理或改埠轉發，請補上該標頭。");
            } else {
              cfHint(connFailHint(host, r2 && r2.message));
            }
          });
          return;
        }
        probeImage(buildSnap(v), 15000).then(function (ok) {
          if (ok) {
            cfHint("連線成功：已取得攝影機畫面，確認無誤後按「新增攝影機／儲存變更」。");
            cfPreviewStart(v);
            return;
          }
          // 取不到畫面時，向 go2rtc 讀取實際錯誤訊息（例如 net/url: invalid userinfo、wrong user/pass、i/o timeout），
          // 才能分辨真正原因，而非一律顯示「帳號密碼錯誤」。
          fetchGo2rtcFrameError(v).then(function (detail) {
            var msg = "go2rtc 主機可連線，但無法取得畫面。";
            if (detail) msg += "go2rtc 回應：" + detail + "。";
            msg += "常見原因：① tools\\go2rtc\\go2rtc.yaml 仍是最初的範例文字（相機帳號:相機密碼）→ 請把本頁「複製 go2rtc.yaml」的內容覆蓋過去並重新啟動 go2rtc；② 相機 IP／相機帳號密碼有誤；③ 相機離線或 /stream1 路徑不符。";
            cfHint(msg);
          });
        });
      });
    }

    function applyCam(cam) {
      var hls = buildHls(cam);
      if (cam && cam.id) state.activeCamId = cam.id;
      setStreamConfig({ streamType: hls ? "hls" : "snapshot", streamUrl: hls || buildSnap(cam) }, true);
      saveLaneStream();
      renderCamList();
      setProgress("已套用攝影機「" + (cam.name || cam.ip) + "」為影像來源，正在開啟影像...", true);
      return startSource();
    }

    function removeCam(id) {
      var list = loadCams();
      var cam = null;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) cam = list[i];
      if (!cam) return;
      if (!confirm("確定要刪除攝影機「" + (cam.name || cam.ip || "未命名") + "」？")) return;
      saveCams(list.filter(function (c) { return c.id !== id; }));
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
      } catch (_e) { cfHint("複製失敗，請手動選取網址。"); }
    }
    function copyText(text, done) {
      if (!text) { cfHint("尚無網址可複製。"); return; }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
          return;
        }
      } catch (_e) {}
      fallbackCopy(text, done);
    }
    // 複製純文字並以頁面進度列回報（供「複製 go2rtc.yaml」等非精靈按鈕使用）
    function copyPlain(text, successMsg) {
      if (!text) { setProgress("尚無內容可複製。", true); return; }
      var done = function () { setProgress(successMsg || "已複製。", false); };
      var ta = function () {
        var el = document.createElement("textarea");
        el.value = text;
        el.setAttribute("readonly", "readonly");
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
        done();
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(function () { try { ta(); } catch (_e) { setProgress("複製失敗，請手動選取內容。", true); } });
          return;
        }
      } catch (_e) {}
      try { ta(); } catch (_e2) { setProgress("複製失敗，請手動選取內容。", true); }
    }

    // 取得 go2rtc 目前設定的串流名稱（GET /api/streams）。主機不可達或 CORS 受阻時回傳 null。
    function fetchGo2rtcStreams(host) {
      var h = String(host || "").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
      if (!h) return Promise.resolve(null);
      var ac = (typeof AbortController !== "undefined") ? new AbortController() : null;
      var timer = setTimeout(function () { if (ac) ac.abort(); }, 6000);
      return fetch("http://" + h + "/api/streams", { method: "GET", mode: "cors", cache: "no-store", signal: ac ? ac.signal : undefined })
        .then(function (r) { clearTimeout(timer); return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data || typeof data !== "object") return null;
          return Object.keys(data).filter(function (k) { return k && k.charAt(0) !== "_"; });
        })
        .catch(function () { clearTimeout(timer); return null; });
    }

    // 取不到畫面時，向 go2rtc 讀取該串流的實際錯誤訊息（go2rtc 會回非 200 並附上原因，
    // 例如 net/url: invalid userinfo、wrong user/pass、i/o timeout），以便顯示真正原因。
    function fetchGo2rtcFrameError(v) {
      var url = buildSnap(v);
      if (!url) return Promise.resolve("");
      var ac = (typeof AbortController !== "undefined") ? new AbortController() : null;
      var timer = setTimeout(function () { if (ac) ac.abort(); }, 8000);
      var clear = function () { clearTimeout(timer); };
      return fetch(url, { method: "GET", mode: "cors", cache: "no-store", signal: ac ? ac.signal : undefined })
        .then(function (r) {
          clear();
          if (r && r.ok) return "";
          return (r && r.text ? r.text() : Promise.resolve("")).catch(function () { return ""; });
        })
        .then(function (txt) { return String(txt || "").replace(/\s+/g, " ").trim().slice(0, 160); })
        .catch(function () { clear(); return ""; });
    }

    // 讀取 go2rtc 的串流清單填入 datalist；若欄位仍是未改動的預設名稱，自動改用實際的第一個串流，避免名稱不符造成 404。
    function refreshStreamOptions() {
      if (!els.cfHost || !els.cfSrcList) return;
      var host = String(els.cfHost.value || "").trim();
      if (!host) return;
      fetchGo2rtcStreams(host).then(function (names) {
        if (!names) return;
        els.cfSrcList.innerHTML = names.map(function (n) {
          return '<option value="' + escapeHtml(n) + '"></option>';
        }).join("");
        var cur = els.cfSrc ? String(els.cfSrc.value || "").trim() : "";
        if (els.cfSrc && names.length && (!cur || cur === DEFAULT_STREAM_NAME)) {
          els.cfSrc.value = names[0];
          cfRefresh();
        }
      });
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
    function probeUrl(url, mode, timeoutMs) {
      return new Promise(function (resolve) {
        var ac = (typeof AbortController !== "undefined") ? new AbortController() : null;
        var timer = setTimeout(function () { if (ac) ac.abort(); }, timeoutMs || 6000);
        fetch(url, { method: "GET", mode: mode, cache: "no-store", signal: ac ? ac.signal : undefined })
          .then(function (r) { clearTimeout(timer); resolve({ ok: true, status: r.status, type: r.type }); })
          .catch(function (e) { clearTimeout(timer); resolve({ ok: false, name: (e && e.name) || "", message: (e && e.message) || "" }); });
      });
    }

    // 以「實際載入一張影像」判斷能否取得畫面；go2rtc 來源失敗時會回 HTTP 200 但空內容，
    // 因此只探測 HTTP 狀態不可靠，必須確認能解碼成圖片。
    function probeImage(url, timeoutMs) {
      return new Promise(function (resolve) {
        var img = new Image();
        var done = false;
        var timer = setTimeout(function () { if (!done) { done = true; img.onload = img.onerror = null; img.src = ""; resolve(false); } }, timeoutMs || 10000);
        img.onload = function () { if (done) return; done = true; clearTimeout(timer); resolve(true); };
        img.onerror = function () { if (done) return; done = true; clearTimeout(timer); resolve(false); };
        img.src = url;
      });
    }

    // 產生「無法連線」的具體原因與解法（區分瀏覽器阻擋 vs. 網路／防火牆）
    function connFailHint(host, errMsg) {
      var isHttps = (location.protocol === "https:");
      var isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
      var blocked = /local network|mixed content|insecure|not allowed|Permission|blocked|CORS/i.test(errMsg || "");
      if (isHttps && !isLocalHost) {
        return "無法連線到 " + host + "。本頁是以 HTTPS 開啟，瀏覽器會阻擋對內網 HTTP 位址（http://" + host + "）的請求（混合內容／本機網路存取限制）。請改以 http 開啟本頁（例如在本機用 http://localhost 或 http://本機IP 開啟），或讓 go2rtc 改以 HTTPS 提供後再試。";
      }
      if (blocked) {
        return "無法連線到 " + host + "。瀏覽器阻擋了對內網位址（http://" + host + "）的存取（本機網路存取權限／CSP）。請確認本頁來源為本機（http://localhost 或 http://本機IP）後重試。";
      }
      return "無法連線到 " + host + "。請①在瀏覽器新分頁開 http://" + host + "/ 看是否出現 go2rtc 頁面（連不上＝go2rtc 未啟動或 IP／防火牆問題；Windows 首次啟動請在防火牆提示按「允許」）②確認瀏覽裝置與 go2rtc 在同網段。";
    }

    // 「影像畫面」分頁上方的子子分頁：以攝影機名稱列出，點選即切換該台影像
    function renderCamTabs() {
      if (!els.camTabs) return;
      var cams = loadCams();
      if (!cams.length) {
        els.camTabs.innerHTML = '<span class="lpr-cam-subtabs-empty">尚未新增攝影機，請先新增 RTSP 來源。</span>';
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
      // 無「影像畫面／即時辨識」分頁時（例如後台僅有「車道設定」），不自動開啟影像。
      if (!panelEnabled("viewer") && !panelEnabled("camera")) return;
      if (state.destroyed || state.activeCamId || state.cameraOn) return;
      var cams = loadCams();
      if (!cams.length) return;
      applyCam(cams[0]);
    }

    function renderCamList() {
      renderCamTabs();
      if (els.camList) {
        var cams = loadCams();
        if (!cams.length) {
          els.camList.innerHTML = '<div class="empty-state">尚無攝影機，請於上方表單填入 IP、相機帳密與 go2rtc 主機後按「新增攝影機」。</div>';
        } else {
          els.camList.innerHTML = cams.map(function (c) {
            var meta = (c.ip || "未填 IP") + (c.port ? ":" + c.port : "");
            meta += " · 串流 " + streamName(c);
            meta += " · go2rtc " + (normHost(c) || "未設定");
            var on = c.id === state.activeCamId;
            var snap = buildSnap(c);
            var thumbSrc = snap ? snap + (snap.indexOf("?") >= 0 ? "&" : "?") + "_t=" + Date.now() : "";
            return '<div class="list-item cam-item" data-cam-id="' + escapeHtml(c.id) + '">' +
              '<div class="cam-thumb-wrap">' +
                (thumbSrc ? '<img class="cam-thumb hidden" data-cam-thumb alt="" src="' + escapeHtml(thumbSrc) + '" />' : '') +
                '<span class="cam-thumb-fallback">無預覽</span>' +
              '</div>' +
              '<div class="list-item-main">' +
                '<div class="list-item-title">' + escapeHtml(c.name || c.ip || "未命名攝影機") +
                  (on ? ' <span class="status-tag active">使用中</span>' : '') +
                '</div>' +
                '<div class="list-item-meta">' + escapeHtml(meta) + '</div>' +
                '<div class="cam-status"><span class="status-tag" data-cam-status>檢測中…</span></div>' +
              '</div>' +
              '<div class="cam-item-actions">' +
                '<button class="cam-btn cam-btn-primary" type="button" data-cam-act="use" style="min-height:36px;padding:0 12px;">套用</button>' +
                '<button class="cam-btn cam-btn-secondary" type="button" data-cam-act="edit" style="min-height:36px;padding:0 12px;">編輯</button>' +
                '<button class="cam-btn cam-btn-ghost" type="button" data-cam-act="del" style="min-height:36px;padding:0 12px;">刪除</button>' +
              '</div>' +
            '</div>';
          }).join("");
          bindThumbStatus();
        }
      }
      renderCamYaml();
    }
    // 以縮圖載入結果顯示每台攝影機的連線狀態（線上／離線）
    function bindThumbStatus() {
      if (!els.camList) return;
      els.camList.querySelectorAll(".cam-item").forEach(function (item) {
        var img = item.querySelector("[data-cam-thumb]");
        var status = item.querySelector("[data-cam-status]");
        var setStatus = function (ok) {
          if (status) { status.textContent = ok ? "線上" : "離線"; status.className = "status-tag " + (ok ? "online" : "offline"); }
          item.classList.toggle("cam-online", ok);
          item.classList.toggle("cam-offline", !ok);
        };
        if (!img) { setStatus(false); return; }
        img.addEventListener("load", function () { img.classList.remove("hidden"); item.classList.add("cam-has-thumb"); setStatus(true); });
        img.addEventListener("error", function () { img.classList.add("hidden"); setStatus(false); });
      });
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
      state.snapFails = 0;   // 連續失敗次數（達上限即停止輪詢，避免持續對 go2rtc／相機重試）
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
        state.snapFails = 0;
        state.snapFrame = pre;                          // 最新已載入影格（供辨識擷取）
        if (els.streamImg) els.streamImg.src = pre.src;  // 顯示（同網址多為快取，不重複下載）
      };
      pre.onerror = function () {
        if (state.destroyed) return;
        state.snapFails = (state.snapFails || 0) + 1;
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
        // 連續失敗達上限即停止輪詢：避免相機／go2rtc 不通時每秒重試（會讓 go2rtc 一直噴 ERR）
        if (state.snapFails >= 5) {
          if (state.snapTimer) { clearInterval(state.snapTimer); state.snapTimer = null; }
          setProgress("快照連續 " + state.snapFails + " 次讀取失敗，已停止自動更新（避免持續對 go2rtc／相機重試）。請確認相機帳密與 go2rtc 狀態後，重新選擇攝影機。", true);
          return;
        }
        setProgress("快照讀取失敗：請確認網址可連線（例如 http://主機:1984/api/frame.jpeg?src=camera1）。", true);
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

    // 由原始影格輸出完整畫面 JPEG（與即時影像相同視角），供「車牌影像」欄顯示
    function frameSnapshot(cv) {
      if (!cv) return null;
      try { return cv.toDataURL("image/jpeg", 0.9); } catch (_e) { return null; }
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

    // ------- 在地 LPR 辨識服務（自架 PaddleOCR；可選） -----------------------
    //   於「車牌掃描設定」填入服務位址後，辨識優先交由該服務；未設定／逾時／無結果時回退內建 OCR。
    function lprSvcKey() { return "lpr_service_url_" + (state.communityId || "default"); }
    function getLprServiceUrl() {
      var u = String(state.lprService || "").trim();
      if (!u) return "";
      u = u.replace(/\/+$/, "");
      if (!/^https?:\/\//i.test(u)) u = "http://" + u;
      return u;
    }
    function loadLprService() {
      var v = "";
      try { v = localStorage.getItem(lprSvcKey()) || ""; } catch (_e) {}
      state.lprService = v;
      if (els.lprSvc) els.lprSvc.value = v;
    }
    function saveLprService(raw) {
      var v = String(raw || "").trim();
      state.lprService = v;
      state.lprSvcCooldownUntil = 0; // 位址變更：清除冷卻，重新嘗試連線
      try { v ? localStorage.setItem(lprSvcKey(), v) : localStorage.removeItem(lprSvcKey()); } catch (_e) {}
    }
    async function testLprService() {
      var url = getLprServiceUrl();
      if (!url) { setProgress("請先填入在地 LPR 服務位址（例如 http://127.0.0.1:8099）。", true); return; }
      setProgress("正在測試在地 LPR 服務：" + url + " ...", false);
      try {
        var ctl = new AbortController();
        var timer = setTimeout(function () { ctl.abort(); }, 5000);
        var r = await fetch(url + "/health", { signal: ctl.signal });
        clearTimeout(timer);
        if (!r.ok) { state.lprSvcCooldownUntil = Date.now() + LPR_SERVICE_COOLDOWN_MS; setProgress("在地 LPR 服務回應異常（HTTP " + r.status + "）。", true); return; }
        var j = await r.json();
        if (j && j.ready) { state.lprSvcCooldownUntil = 0; setProgress("在地 LPR 服務連線成功，模型已就緒（" + (j.model || "") + "）。", false); }
        else setProgress("已連線服務，但模型尚未就緒，請稍候再試。", true);
      } catch (_e) {
        state.lprSvcCooldownUntil = Date.now() + LPR_SERVICE_COOLDOWN_MS;
        setProgress("無法連線在地 LPR 服務。請確認已於 tools\\lpr-service 執行 start-lpr.bat，且位址正確。", true);
      }
    }
    function bindLprService() {
      if (els.lprSvc) els.lprSvc.addEventListener("change", function () { saveLprService(els.lprSvc.value); });
      if (els.lprSvcTest) els.lprSvcTest.addEventListener("click", function () {
        saveLprService(els.lprSvc ? els.lprSvc.value : "");
        testLprService();
      });
    }
    // 呼叫在地服務辨識單張影像；回傳 LPRCore 相同形狀的 best（僅採納符合台灣車牌格式者，否則回 null 以回退）
    // overrideOptions：未傳時採「已套用」的調校參數；傳 null 表示不帶調校；傳物件則以該參數為準（供「測試辨識」用）
    async function recognizeViaLprService(dataUrl, overrideOptions) {
      var base = getLprServiceUrl();
      if (!base) return null;
      // 服務先前連線失敗且仍在冷卻期內：不重試，直接回退內建 OCR，避免每次掃描都久候逾時
      if (Date.now() < state.lprSvcCooldownUntil) return null;
      var ctl = new AbortController();
      var timer = setTimeout(function () { ctl.abort(); }, LPR_SERVICE_TIMEOUT_MS);
      var resp = null;
      try {
        resp = await fetch(base + "/recognize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image: dataUrl, options: overrideOptions !== undefined ? overrideOptions : getTuneOptions() }),
          signal: ctl.signal,
        });
      } catch (_e) {
        state.lprSvcCooldownUntil = Date.now() + LPR_SERVICE_COOLDOWN_MS; // 連線失敗：進入冷卻
        return null;
      } finally {
        clearTimeout(timer);
      }
      if (!resp || !resp.ok) {
        state.lprSvcCooldownUntil = Date.now() + LPR_SERVICE_COOLDOWN_MS; // 回應異常：進入冷卻
        return null;
      }
      state.lprSvcCooldownUntil = 0; // 連線成功：解除冷卻
      var data = null;
      try { data = await resp.json(); } catch (_e) { return null; }
      if (!data || !data.ok) return null;

      // 除錯：將 LPR 服務原始回應輸出到主控台
      try { console.log("[LPR] 服務回應：", JSON.stringify(data)); } catch (_e) {}

      var cands = [];
      if (data.text) cands.push({ text: String(data.text), confidence: typeof data.confidence === "number" ? data.confidence : 0 });
      (Array.isArray(data.plates) ? data.plates : []).forEach(function (p) {
        if (p && p.text) cands.push({ text: String(p.text), confidence: typeof p.confidence === "number" ? p.confidence : 0 });
      });
      var best = null;
      cands.forEach(function (c) {
        var formatted = window.LPRCore.formatPlate(c.text);
        if (!formatted) return;
        var m = window.LPRCore.matchTWFormat(formatted);
        if (!m) return; // 僅採納符合台灣車牌格式的候選
        var score = m.score * 1000 + c.confidence;
        if (!best || score > best._s) {
          best = {
            plate: formatted,
            confidence: Math.round(c.confidence || 0),
            rule: m.rule,
            score: m.score,
            edits: m.edits || 0,
            pipeline: "lpr-service",
            rawOCR: c.text,
            variant: data.variant || "",
            _s: score,
          };
        }
      });
      if (best) { delete best._s; return best; }
      return null;
    }

    // ------- 辨識調校（前處理參數） -------------------------------------------
    //   參數儲存於本機 localStorage：lpr_tune_{communityId}。
    //   按「套用至自動掃描」後，自動掃描與「測試辨識」皆會帶入 options；
    //   在地 LPR 服務與內建 OCR 會先做相同前處理（灰階→對比→反色→二值化）。
    function tuneKey() { return "lpr_tune_" + (state.communityId || "default"); }
    // 目前介面上的調校參數（不論是否已套用；供「測試辨識」與預覽使用）
    function currentTuneOptions() {
      return {
        grayscale: !!state.tune.grayscale,
        contrast: state.tune.contrast,
        binarize: !!state.tune.binarize,
        invert: !!state.tune.invert,
        threshold: state.tune.threshold,
      };
    }
    // 僅在「已套用」時回傳參數，未套用時回 null（辨識行為與原本相同）
    function getTuneOptions() {
      return state.tuneApplied ? currentTuneOptions() : null;
    }
    function loadTune() {
      var t = { grayscale: false, contrast: 1, binarize: false, invert: false, threshold: 60 };
      var applied = false;
      try {
        var raw = localStorage.getItem(tuneKey());
        if (raw) {
          var o = JSON.parse(raw) || {};
          if (typeof o.grayscale === "boolean") t.grayscale = o.grayscale;
          if (typeof o.contrast === "number" && o.contrast >= 1) t.contrast = o.contrast;
          if (typeof o.binarize === "boolean") t.binarize = o.binarize;
          if (typeof o.invert === "boolean") t.invert = o.invert;
          if (typeof o.threshold === "number" && o.threshold >= 0 && o.threshold <= 255) t.threshold = o.threshold;
          applied = !!o.applied;
        }
      } catch (_e) {}
      state.tune = t;
      state.tuneApplied = applied;
      syncTuneUI();
    }
    function saveTune() {
      try {
        localStorage.setItem(tuneKey(), JSON.stringify({
          grayscale: state.tune.grayscale, contrast: state.tune.contrast,
          binarize: state.tune.binarize, invert: state.tune.invert,
          threshold: state.tune.threshold, applied: state.tuneApplied,
        }));
      } catch (_e) {}
    }
    function syncTuneUI() {
      if (els.tuneGray) els.tuneGray.checked = !!state.tune.grayscale;
      if (els.tuneContrast) els.tuneContrast.checked = state.tune.contrast > 1;
      if (els.tuneBinarize) els.tuneBinarize.checked = !!state.tune.binarize;
      if (els.tuneInvert) els.tuneInvert.checked = !!state.tune.invert;
      if (els.tuneThreshold) els.tuneThreshold.value = String(state.tune.threshold);
      if (els.tuneThresholdVal) els.tuneThresholdVal.textContent = String(state.tune.threshold);
    }
    function syncTuneFromUI() {
      state.tune.grayscale = !!(els.tuneGray && els.tuneGray.checked);
      state.tune.contrast = (els.tuneContrast && els.tuneContrast.checked) ? 1.6 : 1;
      state.tune.binarize = !!(els.tuneBinarize && els.tuneBinarize.checked);
      state.tune.invert = !!(els.tuneInvert && els.tuneInvert.checked);
      var th = parseInt(els.tuneThreshold ? els.tuneThreshold.value : "60", 10);
      state.tune.threshold = (th >= 0 && th <= 255) ? th : 60;
    }
    function setTuneStatus(msg, isError) {
      if (!els.tuneStatus) return;
      els.tuneStatus.textContent = String(msg || "");
      els.tuneStatus.classList.toggle("is-error", !!isError);
    }
    function showTunePreview(dataUrl) {
      if (!els.tunePreview || !els.tunePreviewEmpty) return;
      if (dataUrl) {
        els.tunePreview.src = dataUrl;
        els.tunePreview.classList.remove("hidden");
        els.tunePreviewEmpty.classList.add("hidden");
      } else {
        els.tunePreview.removeAttribute("src");
        els.tunePreview.classList.add("hidden");
        els.tunePreviewEmpty.classList.remove("hidden");
      }
    }
    // 取得目前影格的原始影像 dataURL（供預覽與測試辨識使用）
    async function getTuneSourceDataUrl() {
      var cv = await grabFrameCanvasRetry();
      if (!cv || !canvasReadable(cv)) return "";
      return frameSnapshot(cv) || "";
    }
    // 產生「送入 AI 之影像」預覽：優先呼叫在地服務 /preview（與辨識完全一致），否則用內建前處理
    async function refreshTunePreview() {
      var seq = ++state.tunePreviewSeq;
      if (state.tunePreviewTimer) { clearTimeout(state.tunePreviewTimer); state.tunePreviewTimer = null; }
      var src = state.tuneLastSource;
      if (!src) {
        src = await getTuneSourceDataUrl();
        if (seq !== state.tunePreviewSeq) return;
        if (!src) { setTuneStatus("尚未取得影像，請先開啟影像畫面或按「測試辨識」。", true); return; }
        state.tuneLastSource = src;
      }
      var opts = currentTuneOptions();
      var base = getLprServiceUrl();
      var dataUrl = "";
      if (base && Date.now() >= state.lprSvcCooldownUntil) {
        try {
          var ctl = new AbortController();
          var timer = setTimeout(function () { ctl.abort(); }, LPR_SERVICE_TIMEOUT_MS);
          var r = await fetch(base + "/preview", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ image: src, options: opts }),
            signal: ctl.signal,
          });
          clearTimeout(timer);
          if (r && r.ok) { var j = await r.json(); if (j && j.ok && j.image) dataUrl = j.image; }
        } catch (_e) {}
      }
      if (!dataUrl && window.LPRCore && window.LPRCore.preprocessWithOptions) {
        var d = await new Promise(function (resolve) {
          window.LPRCore.preprocessWithOptions(src, opts, function (e, out) { resolve(e ? "" : out); });
        });
        dataUrl = d || "";
      }
      if (seq !== state.tunePreviewSeq) return;
      if (dataUrl) {
        showTunePreview(dataUrl);
        setTuneStatus(window.LPRCore && window.LPRCore.hasActiveOptions && window.LPRCore.hasActiveOptions(opts)
          ? "前處理預覽已更新（調整至文字純黑、背景純白效果最佳）。"
          : "尚未啟用前處理選項（目前顯示原始影像）。", false);
      } else {
        setTuneStatus("預覽產生失敗，請確認影像來源或在地 LPR 服務。", true);
      }
    }
    function scheduleTunePreview() {
      if (state.tunePreviewTimer) clearTimeout(state.tunePreviewTimer);
      state.tunePreviewTimer = setTimeout(function () { state.tunePreviewTimer = null; refreshTunePreview(); }, 200);
    }
    // 「測試辨識」：以目前介面參數對當前影格辨識一次並顯示結果（不寫入事件）
    async function testTune() {
      var opts = currentTuneOptions();
      var src = await getTuneSourceDataUrl();
      if (!src) { setTuneStatus("尚未取得影像，請先開啟影像畫面，或稍候再試。", true); return; }
      state.tuneLastSource = src;
      await refreshTunePreview();
      setTuneStatus("測試辨識中…（" + (getLprServiceUrl() ? "在地 LPR 服務" : "內建 OCR") + "）", false);
      var best = null;
      try {
        if (getLprServiceUrl()) best = await recognizeViaLprService(src, opts);
        if ((!best || !best.plate) && window.LPRCore) {
          best = await window.LPRCore.recognizePlate(src, { type: state.currentType, options: opts });
        }
      } catch (_e) { best = null; }
      if (best && best.plate) {
        setTuneStatus("測試辨識結果：" + window.LPRCore.formatPlate(best.plate) +
          (best.rule ? "（" + best.rule.label + "）" : "") + "　信心度 " + (best.confidence || 0) + "%" +
          (state.tuneApplied ? "（已套用至自動掃描）" : "（尚未套用）"), false);
      } else {
        setTuneStatus("測試辨識未取得有效車牌，請調整參數或畫面角度後再試。", true);
      }
    }
    function applyTune() {
      syncTuneFromUI();
      state.tuneApplied = true;
      saveTune();
      if (state.autoRec) { stopAutoRec(); startAutoRec(); }
      setTuneStatus("已套用至自動掃描：每 " + state.scanSec + " 秒的自動辨識將使用目前前處理參數。", false);
    }
    function resetTune() {
      state.tune = { grayscale: false, contrast: 1, binarize: false, invert: false, threshold: 60 };
      state.tuneApplied = false;
      saveTune();
      syncTuneUI();
      refreshTunePreview();
      setTuneStatus("已重設為預設值（辨識回到預設：自動裁切＋多重前處理）。", false);
    }
    function bindTune() {
      [els.tuneGray, els.tuneContrast, els.tuneBinarize, els.tuneInvert].forEach(function (cb) {
        if (cb) cb.addEventListener("change", function () { syncTuneFromUI(); scheduleTunePreview(); });
      });
      if (els.tuneThreshold) {
        els.tuneThreshold.addEventListener("input", function () {
          var v = parseInt(els.tuneThreshold.value, 10);
          if (!(v >= 0 && v <= 255)) v = 60;
          state.tune.threshold = v;
          if (els.tuneThresholdVal) els.tuneThresholdVal.textContent = String(v);
          scheduleTunePreview();
        });
        els.tuneThreshold.addEventListener("change", function () { syncTuneFromUI(); scheduleTunePreview(); });
      }
      if (els.tuneTest) els.tuneTest.addEventListener("click", function () { testTune(); });
      if (els.tuneApply) els.tuneApply.addEventListener("click", function () { applyTune(); });
      if (els.tuneReset) els.tuneReset.addEventListener("click", function () { resetTune(); });
    }

    async function runOCRAggregate(dataUrl) {
      if (state.ocrBusy) return null;
      state.ocrBusy = true;
      try {
        // 優先使用在地 LPR 服務（PaddleOCR）；未設定、逾時或無有效結果時回退瀏覽器內建 OCR
        if (getLprServiceUrl()) {
          var svc = await recognizeViaLprService(dataUrl);
          if (svc && svc.plate && svc.rule) { state.ocrWarm = true; return svc; }
        }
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
        if (base.learnSource) {
          var LSRC = { exact: "學習庫符合", fuzzy: "學習庫近似校正", prefix: "學習庫前綴校正" };
          chips.push('<span class="parcel-meta-item"><b>學習庫</b>' + (LSRC[base.learnSource] || "已校正") + "</span>");
        }
        els.decisionMeta.innerHTML = chips.join("");
      }
      updateLearnHint();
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
      // 修改模式：人工確認／修正後自動建檔至學習庫，用於提高後續辨識度
      await recordLearn(state.pending.plate || "", plate, state.pending.confidence || 0);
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

      // 4) 偵測到車牌 → 擷取「完整畫面」顯示於「車牌影像」欄；另裁切車牌區域放大為高解析供 OCR 使用
      var dataUrl = cropPlateHighRes(cv, box);
      if (!dataUrl) { setProgress("車牌區域裁切失敗，請調整攝影機畫面。", true); return; }
      showCaptured(frameSnapshot(cv) || dataUrl);

      // 5) 以裁切放大的高解析車牌圖進行辨識（優先在地 LPR 服務，否則內建 OCR）
      setProgress("偵測到車牌，已自動拍照；正在進行高解析辨識（" + (getLprServiceUrl() ? "在地 LPR 服務" : "內建 OCR") + "，台灣新式／舊式車牌）...", false);
      var best = await runOCRAggregate(dataUrl);
      // 裁切圖取不到含數字車牌，或 LPR 服務信心度偏低（可能裁切到錯誤區域）時，改以整張畫面再分析一次
      var lowConf = best && best.pipeline === "lpr-service" && typeof best.confidence === "number" && best.confidence < 60;
      if (!best || !best.plate || !/[0-9]/.test(best.plate) || lowConf) {
        var fullUrl = frameSnapshot(cv);
        if (fullUrl) {
          setProgress(lowConf ? "裁切區域信心度偏低，改以整張畫面再次分析..." : "車牌區域未辨識出車牌，改以整張畫面再次分析...", true);
          var bestFull = await runOCRAggregate(fullUrl);
          // 整張畫面結果含數字且（有結果 or 信心度更高）時採用
          if (bestFull && bestFull.plate && /[0-9]/.test(bestFull.plate)) {
            if (!best || !best.plate || !/[0-9]/.test(best.plate) || (bestFull.confidence || 0) > (best.confidence || 0)) {
              best = bestFull;
            }
          }
        }
      }
      if (!best || !best.plate || !/[0-9]/.test(best.plate)) {
        setProgress("已自動拍照，但未辨識出含數字的車牌號碼。請調整角度或光線。", true);
        return;
      }

      // 6) 以學習庫（人工修正累積建檔）校正辨識結果，提高辨識度
      var learnt = applyLearn(best.plate);
      if (learnt.source) best.plate = learnt.plate;

      // 顯示辨識結果，待確認後寫入事件（可直接在輸入框修正車牌）
      var d = decide(best.plate);
      state.pending = { sourceType: "lpr", confidence: best.confidence || 0, plate: best.plate };
      renderDecision({
        plate: best.plate,
        type: (best.rule && best.rule.type) || state.currentType,
        confidence: best.confidence || 0,
        sourceType: "lpr",
        decision: d.decision,
        reason: d.reason,
        entry: d.entry,
        learnSource: learnt.source,
      });
      setProgress("辨識完成（" + (best.pipeline === "lpr-service" ? "在地 LPR 服務" + (best.variant ? "／" + best.variant : "") : "內建 OCR") + "）：" + (best.rule ? best.rule.label : "") + " 信心度 " + (best.confidence || 0) + "%" +
        (learnt.source ? "（學習庫校正）" : "") + "。可直接修正車牌後寫入事件。", d.decision !== "allow");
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
      } catch (_err) {
        /* 車道清單載入失敗不影響攝影機管理 */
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

    // ------- 車牌辨識學習庫（人工修正自動建檔，用於提高辨識度） -----------------
    function learnStoreKey() { return "lpr_learn_" + state.communityId; }

    function rebuildLearnMap() {
      var map = {};
      for (var i = 0; i < state.learnList.length; i++) {
        var it = state.learnList[i];
        if (it && it.plateKey) map[it.plateKey] = it;
      }
      state.learnMap = map;
    }

    function saveLearnLocal() {
      try { localStorage.setItem(learnStoreKey(), JSON.stringify(state.learnList)); } catch (_e) {}
    }

    function loadLearnLocal() {
      var raw = null;
      try { raw = JSON.parse(localStorage.getItem(learnStoreKey()) || "null"); } catch (_e) { raw = null; }
      if (raw && raw.length) { state.learnList = raw; rebuildLearnMap(); }
    }

    async function loadLearn() {
      loadLearnLocal();
      if (!state.db) return;
      try {
        var snap = await state.db.collection("communities").doc(state.communityId).collection(COL_LEARN).get();
        var list = [];
        snap.forEach(function (doc) {
          var d = doc.data() || {};
          list.push({ plateKey: doc.id, plate: d.plate || doc.id, count: d.count || 1, corrections: d.corrections || 0 });
        });
        if (list.length) {
          state.learnList = list;
          rebuildLearnMap();
          saveLearnLocal();
        }
      } catch (_e) {}
    }

    // 人工確認（含修正）後自動建檔：累計筆數與修正次數，作為後續辨識校正依據
    async function recordLearn(ocrPlate, finalPlate, confidence) {
      var key = plateKey(finalPlate);
      if (!key) return;
      var ocrKey = plateKey(ocrPlate);
      var isCorrection = !!(ocrKey && ocrKey !== key);
      var item = state.learnMap[key];
      if (item) {
        item.count = (item.count || 1) + 1;
        if (isCorrection) item.corrections = (item.corrections || 0) + 1;
        item.plate = window.LPRCore.stripDash(finalPlate).toUpperCase();
      } else {
        item = {
          plateKey: key,
          plate: window.LPRCore.stripDash(finalPlate).toUpperCase(),
          count: 1,
          corrections: isCorrection ? 1 : 0,
        };
        state.learnList.push(item);
        state.learnMap[key] = item;
      }
      saveLearnLocal();
      if (!state.db) return;
      try {
        var doc = {
          plate: item.plate,
          count: firebase.firestore.FieldValue.increment(1),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        };
        if (isCorrection) {
          doc.corrections = firebase.firestore.FieldValue.increment(1);
          doc.lastFromPlate = ocrKey || "";
        }
        await state.db.collection("communities").doc(state.communityId).collection(COL_LEARN).doc(key).set(doc, { merge: true });
      } catch (_e) {}
    }

    // 編輯距離（用於容忍 OCR 的單字元誤判）
    function levDistance(a, b) {
      a = String(a || ""); b = String(b || "");
      if (a === b) return 0;
      var n = a.length, m = b.length;
      if (!n) return m;
      if (!m) return n;
      var prev = [], cur = [], i, j;
      for (j = 0; j <= m; j++) prev[j] = j;
      for (i = 1; i <= n; i++) {
        cur[0] = i;
        for (j = 1; j <= m; j++) {
          var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        }
        prev = cur.slice();
      }
      return prev[m];
    }

    // 以學習庫校正 OCR 結果：完全相符／近似（編輯距離 ≤1）／前綴近似
    function applyLearn(plate) {
      var key = plateKey(plate);
      if (!key) return { plate: plate, source: "" };
      if (state.learnMap[key]) return { plate: state.learnMap[key].plate, source: "exact" };
      var i, best = null, bestD = 99;
      for (i = 0; i < state.learnList.length; i++) {
        var it = state.learnList[i];
        if (!it || !it.plateKey) continue;
        if (Math.abs(it.plateKey.length - key.length) > 1) continue;
        var d = levDistance(key, it.plateKey);
        if (d < bestD) { bestD = d; best = it; }
      }
      if (best && bestD <= 1) return { plate: best.plate, source: "fuzzy" };
      // 前綴（字母段）是 OCR 最容易誤判處：若前綴不在學習庫中，改用最相近的已知前綴
      var m = key.match(/^([A-Z]+)(.*)$/);
      if (m) {
        var pre = m[1], rest = m[2];
        var prefixes = {};
        for (i = 0; i < state.learnList.length; i++) {
          var pk = (state.learnList[i] && state.learnList[i].plateKey) || "";
          var pm = pk.match(/^([A-Z]+)(.*)$/);
          if (pm) prefixes[pm[1]] = (prefixes[pm[1]] || 0) + 1;
        }
        if (prefixes[pre] === undefined) {
          var bestPre = "", bestPD = 99;
          for (var p in prefixes) {
            if (Math.abs(p.length - pre.length) > 1) continue;
            var d2 = levDistance(pre, p);
            if (d2 < bestPD) { bestPD = d2; bestPre = p; }
          }
          if (bestPre && bestPD <= 1) return { plate: bestPre + rest, source: "prefix" };
        }
      }
      return { plate: plate, source: "" };
    }

    function updateLearnHint() {
      if (!els.learnHint) return;
      var pend = state.pending || {};
      var cur = (window.LPRCore && els.plateInput) ? (window.LPRCore.normalizePlate(els.plateInput.value) || "") : "";
      var orig = pend.plate ? window.LPRCore.stripDash(pend.plate).toUpperCase() : "";
      var corrected = !!(cur && orig && cur !== orig);
      els.learnHint.textContent = corrected
        ? "將記錄此次修正並自動建檔，用於提升後續辨識度。"
        : "修正車牌後按「寫入事件」，系統會自動記錄建檔以提升辨識度。";
      els.learnHint.classList.toggle("active", corrected);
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

    // 將事件紀錄匯出為 CSV（UTF-8 BOM，Excel 可直接開啟且中文不亂碼）
    function exportEventsCsv() {
      var list = state.events || [];
      if (state.eventFilter !== "all") list = list.filter(function (e) { return String(e.decision || "") === state.eventFilter; });
      if (!list.length) { setProgress("目前沒有可匯出的事件紀錄。", true); return; }
      var headers = ["時間", "車牌", "結果", "車道", "方向", "來源", "信心度(%)", "通行證ID", "閘門開啟"];
      var esc = function (v) {
        var s = String(v == null ? "" : v);
        return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      var rows = [headers.map(esc).join(",")];
      list.forEach(function (e) {
        var decision = String(e.decision || "pending");
        var statusText = decision === "allow" ? "放行" : (decision === "deny" ? "拒絕" : "待確認");
        rows.push([
          formatDateTime(e.createdAt),
          e.plate ? window.LPRCore.formatPlate(e.plate) : "",
          statusText,
          laneName(e.laneId),
          DIRECTION_LABEL[e.direction] || e.direction || "",
          SOURCE_LABEL[e.sourceType] || e.sourceType || "",
          (typeof e.confidence === "number" ? e.confidence : ""),
          e.matchedRefId || "",
          e.gateOpened ? "是" : "否",
        ].map(esc).join(","));
      });
      var csv = "\uFEFF" + rows.join("\r\n");
      var blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "車牌辨識事件_" + formatDateTime(new Date()).replace(/[: ]/g, "-") + ".csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      setProgress("已匯出 " + list.length + " 筆事件紀錄為 CSV。", false);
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
      if (els.cfCopyRtsp) els.cfCopyRtsp.addEventListener("click", function () {
        copyText(els.cfRtsp ? els.cfRtsp.value : "", function () { cfHint("已複製 RTSP 網址，可貼到 go2rtc 設定。"); });
      });
      if (els.cfCopyHls) els.cfCopyHls.addEventListener("click", function () {
        copyText(els.cfHls ? els.cfHls.value : "", function () { cfHint("已複製 HLS 網址。"); });
      });
      if (els.cfDetect) els.cfDetect.addEventListener("click", function () {
        cfHint("正在偵測本機區網 IP…");
        detectLocalIp(function (ip) {
          if (ip) {
            if (els.cfHost) els.cfHost.value = ip + ":1984";
            cfLastHost = els.cfHost ? String(els.cfHost.value || "").trim() : cfLastHost;
            cfRefresh();
            cfHint("已填入本機 IP：" + ip + ":1984（若 go2rtc 執行於其他裝置，請改填該裝置 IP）。");
          } else {
            cfHint("無法自動偵測 IP。請在執行 go2rtc 的電腦開啟 PowerShell 輸入 ipconfig，取「IPv4 位址」後填入，例如 192.168.1.10:1984。");
          }
        });
      });
      if (els.cfScan) els.cfScan.addEventListener("click", function () {
        if (els.cfScanWrap) els.cfScanWrap.classList.toggle("hidden");
        cfHint("請先雙擊 tools\\go2rtc\\scan-cameras.bat 掃描區網，再把結果貼到下方按「解析並排除已設定」。");
      });
      if (els.cfScanParse) els.cfScanParse.addEventListener("click", function () { cfScanParse(); });
      if (els.cfScanClear) els.cfScanClear.addEventListener("click", function () { cfScanClear(); });
      if (els.cfScanResult) els.cfScanResult.addEventListener("click", function (ev) {
        var t = ev.target;
        var btn = t && t.closest ? t.closest("[data-scan-ip]") : null;
        if (!btn) return;
        var ip = btn.getAttribute("data-scan-ip") || "";
        if (els.cfIp) els.cfIp.value = ip;
        cfRefresh();
        cfHint("已填入攝影機 IP：" + ip + "。請確認相機帳號密碼後按「測試連線」。");
      });
      if (els.cfTest) els.cfTest.addEventListener("click", function () { cfTestConn(); });
      if (els.cfSave) els.cfSave.addEventListener("click", function () { cfSaveCam(); });
      if (els.cfCancel) els.cfCancel.addEventListener("click", function () { cfResetForm(); cfHint("已取消編輯。"); });
      // 彈跳視窗：由「新增攝影機」開啟；X 或點遮罩空白處關閉
      if (els.camAddBtn) els.camAddBtn.addEventListener("click", function () { cfResetForm(); cfOpenModal(); });
      if (els.camModalClose) els.camModalClose.addEventListener("click", function () { cfResetForm(); cfHint(""); });
      if (els.camModalMask) els.camModalMask.addEventListener("mousedown", function (ev) {
        if (ev.target === els.camModalMask) { cfResetForm(); cfHint(""); }
      });
      // go2rtc 設定檔彈跳視窗：按鈕開啟；X 或點遮罩空白處關閉
      if (els.go2rtcCfgBtn) els.go2rtcCfgBtn.addEventListener("click", function () {
        if (els.go2rtcCfgMask) els.go2rtcCfgMask.classList.remove("hidden");
      });
      if (els.go2rtcCfgClose) els.go2rtcCfgClose.addEventListener("click", function () {
        if (els.go2rtcCfgMask) els.go2rtcCfgMask.classList.add("hidden");
      });
      if (els.go2rtcCfgMask) els.go2rtcCfgMask.addEventListener("mousedown", function (ev) {
        if (ev.target === els.go2rtcCfgMask) els.go2rtcCfgMask.classList.add("hidden");
      });
      if (els.btnCopyCamYaml) els.btnCopyCamYaml.addEventListener("click", function () {
        copyPlain(els.camYaml ? els.camYaml.value : "", "已複製 go2rtc.yaml，可貼到與 go2rtc.exe 同資料夾的 go2rtc.yaml。");
      });
      if (els.btnCopyGo2rtcSteps) els.btnCopyGo2rtcSteps.addEventListener("click", function () {
        copyPlain(GO2RTC_STEPS, "已複製 go2rtc 啟動步驟，可貼到記事本或命令列參考。");
      });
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
      if (els.cfHost) els.cfHost.addEventListener("blur", function () {
        cfLastHost = String(els.cfHost.value || "").trim();
        refreshStreamOptions();
      });
      var fields = [els.cfName, els.cfIp, els.cfPort, els.cfUser, els.cfPass, els.cfStream, els.cfHost, els.cfSrc];
      for (var i = 0; i < fields.length; i++) {
        var f = fields[i];
        if (!f) continue;
        f.addEventListener("input", function () { cfRefresh(); });
        f.addEventListener("change", function () { cfRefresh(); });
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
            cfEditCam(id);
          } else if (act === "del") {
            removeCam(id);
          }
        });
      }
      cfResetForm();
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
      if (els.plateInput) els.plateInput.addEventListener("input", updateLearnHint);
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
      if (els.btnExportEvents) els.btnExportEvents.addEventListener("click", function () { exportEventsCsv(); });
      if (els.btnReloadWhitelist) els.btnReloadWhitelist.addEventListener("click", function () { loadWhitelist(); });
      if (els.btnAddWhitelist) els.btnAddWhitelist.addEventListener("click", function () { addWhitelist(); });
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
      bindLprService(); loadLprService();
      loadTune(); bindTune();
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("beforeunload", onBeforeUnload);
      initHintForUnsupportedMedia();

      // 影像／攝影機相關初始化：
      //   liveUI＝「影像畫面」或「即時辨識」分頁存在（才有 video / 串流設定等元件）。
      //   camSection＝「攝影機（RTSP 來源）」區塊存在（後台可能已搬到「車道設定」分頁）。
      //   只要攝影機區塊存在，就需載入攝影機清單，讓表單與列表可用。
      var liveUI = panelEnabled("viewer") || panelEnabled("camera");
      var camSection = !!root.querySelector('[data-role="cameraSection"]');
      if (liveUI) {
        setStreamConfig({ streamType: "local", streamUrl: "" }, true);
        updateStreamBadge();
        loadScanSec();
        autoSelectFirstCam();
      }
      if (liveUI || camSection) hydrateCams();

      if (state.db) {
        try {
          var fb = typeof firebase !== "undefined" ? firebase : null;
          if (fb && fb.auth) {
            var user = fb.auth().currentUser;
            if (user) state.userId = String(user.uid || "");
            state.authUnsub = fb.auth().onAuthStateChanged(function (u) {
              if (state.destroyed) return;
              state.userId = u ? String(u.uid || "") : "";
              if (u) {
                loadLanes();
                if (panelEnabled("whitelist")) loadWhitelist();
                if (panelEnabled("events")) loadEvents();
              }
            });
          }
        } catch (_e) {}
        loadLanes().then(function () { renderLaneSelect(); });
        if (panelEnabled("whitelist")) loadWhitelist();
        if (panelEnabled("events")) loadEvents();
        loadLearn();
      } else {
        setProgress("尚未連線資料庫，事件與白名單將無法儲存。", true);
        loadLearn();
      }

      if (liveUI && typeof Tesseract !== "undefined" && typeof window.LPRCore !== "undefined") {
        setTimeout(function () { if (!state.destroyed) warmupTesseract(); }, 400);
      } else if (liveUI) {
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
      reload: function () { loadLanes(); loadWhitelist(); loadEvents(); loadLearn(); },
      destroy: destroy,
      root: root,
    };
  }

  window.NwLaneRecognize = { mount: mount, STREAM_LABEL: STREAM_LABEL };
})();
