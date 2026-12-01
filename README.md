# QAi生活網｜智慧社區整合服務平台（PWA）

> **產品簡介**：QAi生活網是專為「公寓大廈 / 社區管委會 / 住戶」打造的**全端數位智慧社區整合平台**。以 **PWA（漸進式網路應用程式）** 架構開發，免安裝 App、手機加入主畫面即可使用，涵蓋「住戶服務、後台管理、數位管控、關懷救援」四大面向，協助社區全面**無紙化、數位化、節省管理人力、提升居住生活品質**。
>
> **技術堆疊**：`Firebase Auth / Firestore / Storage` + `原生 HTML / CSS / JavaScript` + `Service Worker（PWA 離線快取）` + `WebRTC 對講`
>
> **目前版本**：CACHE_VERSION `nwapp-v911`（每次升級需同步三項版本，詳見後方部署 SOP）

> **2026-11-30**：後台「文件預覽」的「意見反應 QR」文件，將卡片內 QAi Logo 替換為西北寶寶角色圖 `photo/xibei-baby.png`（替代文字「西北寶寶」），保持既有版面尺寸；Service Worker 預快取新增此圖，確保離線時也可顯示。版本：`admin.html` `js/admin.js?v=468`、`sw.js` CACHE_VERSION `nwapp-v911`。

> **2026-11-30**：修正後台「文件預覽」彈窗社區資訊顯示錯誤（顯示為社區文件 ID 與「預設社區」）。原因為彈窗僅以 `state.communities.find(c => c.id === 社區ID)` 查找，當社區清單尚未載入或查找未命中時，會退回 `{ id: 社區ID, name: "預設社區" }`。修正：`js/admin.js` 新增 `findCommunityRecord()`（同時比對 `id`、`docId`、`username`，大小寫無關），並將 `openAppDownloadModal80()` 改為 `async`，依序以目前社區 ID、登入者社區、網址 `?c=` 查找；仍找不到時直接讀取 `communities` 文件，並以 `username` / `id` 欄位查詢相容舊版以社區代號建檔的資料，結果寫回 `state.communities`。修正後「社區代號」與「社區名稱」正確顯示（例如 `B206` / `新月天地`）。版本：`js/admin.js?v=467`、`sw.js` CACHE_VERSION `nwapp-v910`。

> **2026-11-30**：後台「文件預覽」彈窗的「意見反應 QR」分頁版面改為比照正式列印檔 `QR code意見反應_*.docx` 的樣式：整頁滿版紅色漸層底（上緣 `#FE0000`、下緣暗紅），中央為白色大圓角卡，卡內自上而下為 36pt 紅色標題「西北保全住戶意見反應單」`#EE0000`、20pt 歡迎說明文字、94mm 大 QR Code（內容為 `https://nw-com.github.io/nw-checkin-all-2026/feedback.html?id=社區代號&name=社區名稱`）、16pt `#C00000` 的「社區代號 社區名稱」、約 43mm 公司 Logo（`logo.svg?v=4`）與「西北保全股份有限公司」；卡片下方紅底區以白色文字顯示「台北、新北　服務專線：02-2555-5389」與「桃園　服務專線：03-302-6868」。實作：`js/admin.js` 新增 `buildFeedbackDoc()` 版面建構函式並接上 `docTabs` 的 `feedback` 分頁；分頁切換與列印時於 `.a4-page` 加上 `is-feedback` 變體，排除既有 12px 紅框與淡紅斜紋背景；`css/admin.css` 新增 `.a4-fb*` 樣式。版本：`admin.html` `css/admin.css?v=97`、`js/admin.js?v=466`、`sw.js` CACHE_VERSION `nwapp-v909`。

> **2026-11-30**：後台點擊頁首「生活網」開啟的彈窗由單一 A4 文件改為「**分頁式文件預覽**」。彈窗上方新增分頁列，除既有「APP 下載說明」外，新增「訪客登記 QR」、「意見反應 QR」、「督勤打卡點 QR」等文件分頁，可切換預覽與列印當前分頁。分頁設定集中於 `docTabs` 陣列，日後新增文件只需於陣列加一筆即可（標籤、列印標題、QR 網址、待啟用標記、備註、使用說明步驟）。「訪客登記 QR」自動對應各社區的 `visitor.html?c=社區代號`；「意見反應 QR」導向 `https://nw-com.github.io/nw-checkin-all-2026/feedback.html?id=社區代號&name=社區名稱`；「督勤打卡點 QR」內容為「社區代號_Check」。彈窗外框改以 `.modal-dialog.a4-preview-dialog` 複合選擇器鎖定為 flex 直向排列，避免被後載入的 `pwa.css` `.modal-dialog`（`display:grid`）覆蓋而導致分頁列被壓縮至幾乎看不見。A4 文件版面同步加強品牌紅色元素：頁面底色加入淡紅斜紋與四角紅色漸層，新增左上／右下紅色斜帶、中央淡浮水印，並強化角落圓環、Logo 紅色圓形底、QR 外框紅色描邊與光暈、標題紅色裝飾線。版本：`admin.html` `css/admin.css?v=96`、`js/admin.js?v=465`、`sw.js` CACHE_VERSION `nwapp-v908`。

> **2026-11-30**：後台「報到投票 → 備存」新增紀錄「**複製成新專案**」功能。於每張紀錄卡新增按鈕，按鈕會先確認再**以該紀錄為範本建立一個全新專案**（名稱自動加「（複製）」），沿用相同的名單、議題、選舉、文件與專案設定，但報到（`checkedIn`）與投票（`votes`、選舉唱票 `tally`）紀錄全部清除歸零、統計重新計算，新專案建立後即設為目前專案並自動開啟編輯彈窗，可直接修改名稱與會議時間。典型用途：第一次會議沒開成，用同一份住戶名冊與相同議題重新開一次會議。子集合寫入依筆數（每批最多 400 筆）與資料量（約 5MB）分批送出，避開單次 commit 上限。版本：`js/admin.js` `v=462`、`sw.js` CACHE_VERSION `nwapp-v904`。

> **2026-11-27**：長者簡易版語音辨識修正兩處。一、包裹相關詞彙擴大：`VOICE_COMMANDS` 的 `parcel` 新增「信件」「信」「掛號信」「包裏」「貨運」「物流」「寄件」「取件」「領件」「收件」等，只要語音提到信件／快遞／包裹就開啟「我的包裹」查詢紀錄。並將問候／道謝／閒聊類指令（`greet`／`thanks`／`who`／`help`／`bye`）移到 `VOICE_COMMANDS` 最後，命中長度相同時讓功能類指令優先（例如「幫我看包裹」會開包裹、「幫我找銀行」會開地圖，而非回覆說明文字）。二、地圖／Google 搜尋改用清乾淨的關鍵字：新增 `voiceSearchQuery()` 移除「請幫我找」「我想找」「附近的」「查一下」等口語用語與語尾助詞，因此「請幫我找洗衣店」會以「洗衣店」查詢，不再把整句拿去搜尋。版本：`js/special-member.js` `v=59`、`special-member.html` `v=82`、`sw.js` CACHE_VERSION `nwapp-v901`。

> **2026-11-27**：後台「功能」清單頻道編號由小至大排序修正：原 `parseFloat("N001")` 會得到 `NaN`，導致帶字母前綴的編號退回依名稱排序；新增 `liveChannelOrderRank()` 擷取編號中的數字，讓 `N001`、`N002`、`N010` 等格式依數值正確排序。無有效編號者維持排最後，同編號依名稱排序。版本：`system.html` `js/system.js?v=61`、`sw.js` CACHE_VERSION `nwapp-v900`。

> **2026-11-27**：修正住戶登入首頁在 PWA 模式下底部導覽被手機系統列遮擋：一般版 `.layout` 改為以 `1fr` 分配內容列、由頁尾內容決定導覽列高度，並於 standalone 模式固定填滿可視畫面，使系統安全區留白不再與固定 `vh` 列高重疊；長者版 `special-member.js` 新增 standalone `visualViewport` 底部遮擋偵測，更新既有 `--wc-bottom-overlay`，在登入／初次渲染及視窗變更後重算頁尾留白。版本：`member.html` CSS `v=15`、`special-member.html` `v=81`、`js/special-member.js` `v=58`、`sw.js` CACHE_VERSION `nwapp-v899`。

> **2026-11-27**：四個影音頁移除頁首文字標題，將搜尋欄與「我的最愛」按鈕移至 Logo 右側的固定 `header`；頁首貼齊視窗頂端左右邊界並置於內容上層。`.ltv-wrap` 改為滿版欄式配置，`main.ltv-grid` 設定可觸控垂直捲動，修正手機無法上下滑動頻道的問題。版本：`livetv.html` `v=10`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=9`、`sw.js` CACHE_VERSION `nwapp-v898`。

> **2026-11-27**：長者簡易版從「功能」面板按上一頁或瀏覽器返回、關閉最後一層面板回到首頁時，底部導覽原會保留「功能」的作用中狀態。修正 `hideSheet()` 在返回首頁時同步將頁尾導覽切回「首頁」，並更新 `special-member.html`／`js/special-member.js` 快取版本。版本：`special-member.html` `v=80`、`js/special-member.js` `v=57`、`sw.js` CACHE_VERSION `nwapp-v897`。

> **2026-11-27**：四個播放頁的節目表面板 `.ltv-sched` 寬度由 30% 調整為**瀏覽器寬度 50%**；面板標題下方新增獨立搜尋框 `#ltvSchedSearch`（比對頻道編號與名稱）及紅心篩選鈕 `#ltvSchedFavOnly`（只列出該頁我的最愛）。每列最愛頻道顯示紅心標記，從頁面頻道卡切換最愛時，節目表清單同步更新；原本面板排序與點選切換播放行為維持不變。版本：`livetv.html` `v=9`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=8`、`sw.js` CACHE_VERSION `nwapp-v896`。

> **2026-11-27**：四個社區播放頁播放器新增「**節目表**」滑入選單，並調整全螢幕鍵位置。播放器結構改為三層：`.ltv-player` 內新增相對定位容器 `.ltv-player-body`（`flex: 1 1 auto`），`.ltv-player-frame` 改為 `position: absolute; inset: 0` 置於其內，使按鈕可相對播放器區域定位。全螢幕鍵 `#ltvFull`（`.ltv-player-full`）由原本的右上角（關閉鍵左側）移至**播放器右下角**（`right`／`bottom: max(12px, env(safe-area-inset-*))`，`z-index: 3`）；`iframe` **左上角**新增圓形圖示鈕 `#ltvSchedBtn`（`.ltv-player-sched`，44×44 白色圓形、行內 SVG 清單圖示、`aria-expanded`）。按下後由左側滑入節目表面板 `.ltv-sched`（`position: absolute; left: 0; top: 0; bottom: 0; width: 30%`，即**瀏覽器 30% 寬度並靠左貼齊左側邊**；背景 `rgba(0, 0, 0, 0.5)` **黑底 50% 透明**；預設 `transform: translateX(-100%)`，加上 `.is-open` 時 `translateX(0)` 並以 `transition: transform 240ms` 呈現滑入動畫）。面板列出**該頁所有頻道**（依 `sortChannels()`／`orderRank()` 由編號小至大、上至下排列，每列顯示編號 `span.ltv-sched-item-order` 與名稱 `span.ltv-sched-item-name`），點選任一頻道即以 `openPlayer()` 切換播放並自動收起面板；目前播放中的頻道以 `.is-active` 標示。再次點擊左上角鈕可收合；按 Esc 時若面板為開啟狀態會先收合面板，否則才關閉播放器。版本：`livetv.html` `v=8`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=7`、`sw.js` CACHE_VERSION `nwapp-v895`。

> **2026-11-26**：四個社區播放頁新增「**我的最愛**」與「**篩選**」功能。每張頻道卡（`.ltv-tile`）右上角新增紅心鈕（`.ltv-tile-fav`，行內 SVG；點選以 `stopPropagation()` 隔離，不觸發播放器開啟；亦可用鍵盤 Enter／空白鍵操作），點選切換最愛狀態。頻道卡上方（`<main class="ltv-grid">` 之前）新增工具列 `.ltv-tools`：搜尋框 `#ltvSearch`（比對**頻道編號或名稱**，即時過濾）與「我的最愛」切換鈕 `#ltvFavOnly`（`aria-pressed` 控制僅顯示最愛）。最愛清單以 `localStorage` 儲存，依頁面各自獨立（鍵：`nwapp.livetv.favs`／`nwapp.livemusic.favs`／`nwapp.broadcasttv.favs`／`nwapp.videotv.favs`）；篩選結果為空時顯示「沒有符合的頻道／影片。」。版本：`livetv.html` `v=7`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=6`、`sw.js` CACHE_VERSION `nwapp-v894`。

> **2026-11-26**：四個社區播放頁（`livetv.html`／`livemusic.html`／`broadcasttv.html`／`videotv.html`）手機直屏改為**一行 2 個頻道**，並依編號（`span.ltv-tile-order`）由小至大排列，同時放大頻道編號與頻道名稱文字。樣式：四頁 `.ltv-grid` 新增 `@media (max-width: 560px) { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }`（桌機維持 `auto-fill, minmax(200px, 1fr)`）；`.ltv-tile-order` 由 `12px`／`24px` 徽章改為 `15px`／`30px`（`padding` `0 9px`），`.ltv-tile-name` 由 `15px` 改為 `18px`。排序：新增 `orderRank()` 取編號中的數字（支援「N001」這類前導字母／補零格式，例：`N001`→1、`N010`→10），`sortChannels()` 改用 `orderRank()` 比較（無編號者排最後、同編號依中文名稱排序）——修正原先 `parseFloat("N001")` 為 `NaN` 導致退回依名稱排序、編號未生效的問題。播放器新增**全螢幕按鍵**：`.ltv-player` 內新增 `#ltvFull`（`.ltv-player-full`，位於關閉鍵左側的白色圓形圖示鈕，44×44，內含行內 SVG 圖示而非文字），點擊 `toggleFullscreen()` 對播放器容器 `requestFullscreen()` 並以 `screen.orientation.lock("landscape")` 嘗試鎖定橫向，再點一下（或按 Esc／關閉）退出；圖示與 `aria-label` 隨 `fullscreenchange` 在「展開（全螢幕）／收合（退出全螢幕）」間切換；關閉播放器時一併 `screen.orientation.unlock()`。版本：`livetv.html` `v=6`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=5`、`sw.js` CACHE_VERSION `nwapp-v893`。

> **2026-11-26**：四個社區播放頁（`livetv.html`／`livemusic.html`／`broadcasttv.html`／`videotv.html`）改為**不分社區／帳號**，所有帳號看到的內容統一一致。`js/system.js` 新增 `FEATURES_GLOBAL_CID`，後台「功能」分頁（電視／音樂／廣播／影片）的頻道設定一律讀寫固定的共用文件 `communities/oOo7WB8YSRo8FGcebLg6/settings/app_config`（即 A001「西北保全」的 app_config，內含既有頻道資料，因此切換為共用後畫面內容不需重新輸入）；`loadFeaturesTab()`／`refreshFeaturesIfActive()`／`bindFeaturesHandlers()` 皆改讀寫該文件；移除 `featuresActiveCommunity()`；`openPage()` 的 `features` 分支改為 `ensureConfigSubscription(FEATURES_GLOBAL_CID)`；「預覽…頁」連結改為不帶 `c=` 參數。四個播放頁移除 `communityId()`，改以常數 `GLOBAL_CONFIG_CID` 讀取同一份設定，`?c=` 參數已不再影響內容。版本：`js/system.js` `v=60`、`livetv.html` `v=5`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=4`、`sw.js` CACHE_VERSION `nwapp-v892`。

> **2026-11-26**：四個社區播放頁標題改名為與住戶端入口一致：「`livetv.html`」→「**直播新聞**」、「`livemusic.html`」→「**創作音樂**」、「`broadcasttv.html`」→「**線上廣播**」、「`videotv.html`」→「**熱門影片**」。另調整頻道圖片上傳：`js/system.js` 的 `featureFileToDataUrl()` 曾試作「GIF 保留原檔以維持動畫」，但因動畫檔體積過大，現**恢復為 GIF 與其他格式一致**——縮至 360px 內後重新編碼為靜態圖（PNG 轉 PNG，其餘轉 JPEG，依容量降階），GIF 動畫不保留。版本：`js/system.js` `v=58`、`livetv.html` `v=3`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=2`、`sw.js` CACHE_VERSION `nwapp-v890`。

> **2026-11-26**：特殊成員頁（`special-member.html`）「常用服務」格狀選單於原四個服務磚下方新增四個功能磚：「**直播新聞**」（`photo/tv01.png`）、「**創作音樂**」（`photo/tv02.png`）、「**線上廣播**」（`photo/tv03.png`）、「**熱門影片**」（`photo/tv04.png`），分別以 `data-action="live-news"`／`"live-music"`／`"live-broadcast"`／`"live-video"` 標記；`js/special-member.js` 的 `handleAction()` 新增對應分支，以 `openFrame()` 於面板內開啟 `livetv.html`／`livemusic.html`／`broadcasttv.html`／`videotv.html`（帶 `c=` 社區代碼）。`openSheet()` 產生的面板 iframe 補上 `allowfullscreen` 與 `allow` 的 `fullscreen`，讓直播頁可全螢幕播放。版本：`js/special-member.js` `v=56`、`special-member.html` `v=79`、`sw.js` CACHE_VERSION `nwapp-v888`。

> **2026-11-26**：「功能」分頁卡片標題左側顯示目前子分頁名稱：`system.html` 的 `tplFeatures` 將 `<h2>功能</h2>` 改為 `<h2><span class="feat-tab-name" id="featTabName">電視</span>功能</h2>`；`css/system.css` 新增 `.feat-tab-name { color: var(--brand); margin-right: 6px; }`；`js/system.js` 的 `loadFeaturesTab()` 於載入／切換子分頁時更新 `#featTabName` 文字為該子分頁名稱（電視／音樂／廣播／影片）。版本：`js/system.js` `v=56`、`css/system.css` `v=13`、`sw.js` CACHE_VERSION `nwapp-v887`。

> **2026-11-26**：系統管理員「功能」分頁子分頁擴充為「**電視／音樂／廣播／影片**」四個，並新增對應社區播放頁 `livetv.html`／`livemusic.html`／`broadcasttv.html`／`videotv.html`。`js/system.js` 將原電視專用邏輯改為通用：新增 `FEATURES_TABS`／`FEATURES_TAB_ORDER` 對應表（子分頁 → 資料鍵 `liveTvChannels`／`liveMusicChannels`／`liveBroadcastChannels`／`liveVideoChannels` 與頁面 `livetv.html`／`livemusic.html`／`broadcasttv.html`／`videotv.html`），並將 `tvChannelId()`／`tvYoutubeId()`／`normalizeLiveTvChannels()`／`sortLiveTvChannels()`／`loadLiveTvChannels()`／`saveLiveTvChannels()`／`tvFileToDataUrl()`／`initFeaturesTv()` 更名為通用版 `featureItemId()`／`featureYoutubeId()`／`normalizeLiveChannels()`／`sortLiveChannels()`／`loadLiveChannels(storeKey)`／`saveLiveChannels(storeKey)`／`featureFileToDataUrl()`／`bindFeaturesHandlers()`＋`loadFeaturesTab()`；四個子分頁**共用同一份表單與清單**（`system.html` 的 `tplFeatures` 表單／清單 ID 改為 `featOrder`／`featName`／`featImage`／`featYoutube`／`featList`／`btnFeatAdd`／`btnFeatCancel`／`featPreviewLink`，唯讀副標題與副標題列維持不顯示），切換子分頁時重新載入該子分頁資料與「預覽…頁」連結；`renderAreaFilterBar()` 的 `features` 分支依 `FEATURES_TAB_ORDER` 渲染四個 `filter-btn`（電視／音樂／廣播／影片）。**YouTube 欄位改為「YouTube 網址（直播或一般影片）」**，直播與一般影片網址皆可（`featureYoutubeId()` 支援 `watch?v=`／`youtu.be`／`embed`／`v`／`shorts`／`live`）。新增 `livemusic.html`／`broadcasttv.html`／`videotv.html`（結構同 `livetv.html`：3:2 圖片磚＋全螢幕 YouTube 播放，各自讀取對應資料鍵）。版本：`js/system.js` `v=55`、`css/system.css` `v=12`、`livetv.html` `v=2`、`livemusic.html`／`broadcasttv.html`／`videotv.html` `v=1`、`sw.js` CACHE_VERSION `nwapp-v886`。

> **2026-11-26**：系統管理員「功能＞電視」子分頁完整實作＋新增社區電視直播頁 `livetv.html`。`system.html` 的 `tplFeatures` 電視面板改為頻道管理表單（**編號**、**頻道名稱**、**頻道圖片**（限 3:2 PNG／JPG／GIF）、**YouTube 直播網址**）＋頻道清單（縮圖、編號、名稱、直播網址）＋「預覽直播頁」連結；`js/system.js` 新增 `featuresTvChannels`／`tvChannelId()`／`tvYoutubeId()`／`normalizeLiveTvChannels()`／`sortLiveTvChannels()`（編號小→大、無編號者最後、同名依中文排序）／`loadLiveTvChannels()`／`saveLiveTvChannels()`（寫入 `communities/{slug}/settings/app_config.liveTvChannels`，公開可讀、管理員／社區人員可寫）／`tvFileToDataUrl()`（GIF 小檔保留原動畫，其餘縮至 360px 內重新編碼 JPEG／PNG，並有 900KB 文件容量防護）／`initFeaturesTv()`（新增／編輯／刪除、表單驗證）；`openPage()` 的 `features` 分支補呼叫 `ensureConfigSubscription()`，`ensureConfigSubscription()` 於 `features` 頁重繪清單；「功能」分頁的**子分頁列改置於頂部列**（`#areaFilter`，樣式同 `filter-btn`）——`renderAreaFilterBar()` 的 `shouldShow` 加入 `features` 並渲染「電視」按鈕、`setActiveFeaturesTab()` 改為更新全文件的 `[data-features-tab]` 與 `.active`，卡片內不再顯示 `.unit-tabs`，且「功能」頁不顯示副標題列（`#pageSubtitle`）。新增 `css/system.css` 的 `.area-filter[hidden]{display:none}`（修正 `display:flex` 蓋掉 UA `[hidden]` 導致子分頁列在其他分頁殘留）。新增 `livetv.html`：由 `?c=`（或 localStorage `csp_active_community_v1`，預設 `default`）決定社區，讀取 `app_config.liveTvChannels` 以 **3:2 圖片磚**呈現所有頻道，點擊圖片進入全螢幕播放（`youtube.com/embed/{videoId}?autoplay=1`，另呼叫 Fullscreen API，ESC／關閉鈕結束），標題列僅保留 logo 與「社區電視」（不含副標題與重新整理鈕）；`css/system.css` 新增 `.tv-*` 樣式（縮圖 3:2，含 860px／560px 響應式）。版本：`js/system.js` `v=54`、`css/system.css` `v=12`、`livetv.html` `v=2`、`sw.js` CACHE_VERSION `nwapp-v885`。

> **2026-11-26**：系統管理員選單（`system.html`）在「商店」右側新增「**功能**」分頁（`data-page="features"`，圖示為電視螢幕），內含子分頁「**電視**」：`system.html` 新增 `tplFeatures` 模板（以 `.unit-tabs` / `.unit-tab-btn` / `.unit-tab-panel` 呈現子分頁）；`js/system.js` 的 `PAGES` 加入 `features`、新增 `renderFeatures()`／`setActiveFeaturesTab()` 與 `openPage()` 的 `features` 分支。子分頁目前為佔位（電視功能建置中）。版本：`js/system.js` `v=53`、`sw.js` CACHE_VERSION `nwapp-v883`。

> **2026-11-26**：長者簡易版語音 TTS「沒有男童／男聲時的降調模擬」：`js/special-member.js` 抽出 `ttsVoiceGender()` 判斷音色性別並記錄於 `_ttsVoiceGender`；`applyTtsVoice()` 依性別設定 `utterance.pitch`——男童聲 `1`、男聲 `0.9`、女聲／未知 `0.6`（降低音高模擬低沉男聲，避免尖細女聲），`rate` 維持 `0.88`。此為手機未安裝男童／男聲時的保底方案。版本：`js/special-member.js` `v=55`、`special-member.html` `v=78`、`sw.js` CACHE_VERSION `nwapp-v882`。

> **2026-11-26**：長者簡易版對講語音操作：`js/special-member.js` 對講面板的撥出按鈕文字由「呼叫」改為「**撥號**」（`#btnIntercomCallAdmin`）；新增 `handleIntercomVoice()`——對講面板（`#intercomCallModal90`）開著時**不需喚醒詞**，說「撥號／撥出／撥打」會自動按下撥號鈕撥出（未撥號、按鈕可用時），說「掛斷／掛掉／結束通話」會自動按下掛斷鈕掛斷（通話中、按鈕可用時）；於全域語音辨識的最終結果迴圈中優先呼叫（`rec.onresult`）。版本：`js/special-member.js` `v=54`、`special-member.html` `v=77`、`sw.js` CACHE_VERSION `nwapp-v881`。

> **2026-11-26**：長者簡易版語音助理新增「聽不懂改用 Google 回覆」：`js/special-member.js` 的 `respondToVoice()` 在無法辨識指令時，不再只回「我還不會回答」，改為——(1) 以新增的 `looksLikePlace()`（`VOICE_PLACE_RE` 比對地址／地名／店家名關鍵字，如路街巷弄號、市區里村、店／公司／銀行／診所／藥局／餐廳／便利商店／超市、公園／車站／捷運／夜市…，以及「在哪／哪裡／怎麼去」等問法）判斷；(2) 是地址／地名／店家 → 回覆並附上「開啟地圖看「…」」按鈕（沿用 `openVoiceMap()`）；(3) 其他問題 → 回覆並附上「用 Google 搜尋「…」」按鈕（新增 `openVoiceSearch()`，開 `https://www.google.com/search?q=`）。回覆紀錄新增 `search` 欄位與按鈕渲染，`voiceReplyText` 事件代理同步支援 `.sp-voice-search`；`css/special-member.css` 新增 `.sp-voice-search`（Google 藍）。版本：`js/special-member.js` `v=53`、`css/special-member.css` `v=59`、`special-member.html` `v=76`、`sw.js` CACHE_VERSION `nwapp-v880`。

> **2026-11-26**：長者簡易版語音彈窗影片左側名稱字級調整：`.sp-voice-name-1`（我是）與 `.sp-voice-name-2`（西北寶寶）的 `font-size` 統一改為 `1.35rem`，與對話文字 `.sp-voice-text`（`#spVoiceAskText`／`#spVoiceReplyText`）同尺寸。版本：`css/special-member.css` `v=58`、`sw.js` CACHE_VERSION `nwapp-v879`。

> **2026-11-26**：長者簡易版語音彈窗影片左側加上兩行名稱：`special-member.html` 於 `.sp-voice-hd` 內、影片前新增 `.sp-voice-name`（`<span class="sp-voice-name-1">我是</span>` 黑字 ＋ `<span class="sp-voice-name-2">西北寶寶</span>` 紅字）；`css/special-member.css` 新增 `.sp-voice-name`（絕對定位靠左、`flex-direction: column`、`align-items: flex-start`、`text-align: left`，兩行靠左對齊）與 `.sp-voice-name-1`（`color: var(--ink)`）／`.sp-voice-name-2`（`color: var(--brand)`）。版本：`css/special-member.css` `v=57`、`special-member.html` `v=75`、`sw.js` CACHE_VERSION `nwapp-v878`。

> **2026-11-26**：長者簡易版語音彈窗的「西北寶寶」動畫（`nwbb.mp4`）水平置中：`css/special-member.css` 的 `.sp-voice-hd` 加 `position: relative` 與 `justify-content: center`，並將關閉鈕 `.sp-voice-close` 改為絕對定位（`position: absolute; top: 50%; right: 0; transform: translateY(-50%)`），不再佔用版面寬度，使影片在彈窗（頁面）中水平置中。版本：`css/special-member.css` `v=56`、`sw.js` CACHE_VERSION `nwapp-v877`。

> **2026-11-26**：長者簡易版語音彈窗的「西北寶寶」動畫（`nwbb.mp4`）去除黑底：`css/special-member.css` 的 `.sp-voice-video` 背景由 `background: #000` 改為 `background: #fff`，讓影片區塊維持白色底（不再出現黑屏）。版本：`css/special-member.css` `v=55`、`sw.js` CACHE_VERSION `nwapp-v876`。

> **2026-11-26**：長者簡易版語音彈窗改為「西北寶寶」動畫＋喚醒詞更名：(1) 彈窗標題（`special-member.html` `#spVoiceTitle`）刪除文字，改為播放根目錄 `nwbb.mp4`（`<video id="spVoiceVideo" src="nwbb.mp4" muted playsinline preload="auto">`，`.sp-voice-video` 置於 `.sp-voice-hd`、`object-fit: contain`）；(2) `js/special-member.js` 新增 `playNwbb()`——開啟彈窗（`openVoicePanel`）與每次 `speak()`／`speakThen()`（回覆或說話）各播放一次、不循環，並以 500ms 節流避免「開啟＋問候語」同時觸發而重複播放；(3) 喚醒詞由「小Q／小丘／小秋」改為「**西北寶寶**」及同音相關詞（`WAKE_TOKENS`：`西北寶寶`／`西寶寶`／`西寶寶寶`／`西北包包`／`西北飽飽`／`西貝寶寶`），`detectWake()` 的去除樣式同步改寫。版本：`js/special-member.js` `v=52`、`css/special-member.css` `v=54`、`special-member.html` `v=74`、`sw.js` CACHE_VERSION `nwapp-v875`。

> **2026-11-26**：長者簡易版語音助理「小Q」更名為「西北寶寶」＋語音音色改為男童聲／男聲：`js/special-member.js` 的 `scoreTtsVoice()` 由「優先台灣中文女聲」反轉為「**優先男童聲，其次男聲**」——新增 `VOICE_BOY_HINTS`（`boy`／`child`／`kid`／`童` 等，+50）、`VOICE_MALE_HINTS` 擴充（`zhiwei`／`yunjhe`／`yunxi`／`yunjian`／`yunyang`／`kangkang`／`liang` 等，+45），女聲改為 −40 避免被挑中；並排除粵語（`zh-hk`／`yue`）以免腔調不合。若裝置無男聲／男童聲則自動退回可用的國語聲音。文字：語音彈窗標題（`special-member.html` `#spVoiceTitle`）「我是小Q」→「我是西北寶寶」；喚醒提示音 `WAKE_GREETING` 與問候回覆 `greet`「我是小Q，有什麼能幫您的?」→「我是西北寶寶，有什麼能為您服務的?」；自我介紹 `who` 一併更名。**喚醒詞仍為「小Q」（`WAKE_TOKENS` 未變動）**。版本：`js/special-member.js` `v=51`、`special-member.html` `v=73`、`sw.js` CACHE_VERSION `nwapp-v874`。

> **2026-11-26**：長者簡易版「我是小Q」語音面板改版：面板（`.sp-voice-box`）由原本 90%×90%（`max-width: 40rem` 上限）放大為 **98%×98%**（移除 `max-width`，真正貼近瀏覽器視窗大小）；內部三個區塊改為 **2:4:4** 高度比例——標題列 `.sp-voice-hd`（`flex: 2 1 0`）＋「您說的話」`.sp-voice-top` 與「回覆」`.sp-voice-bottom`（`.sp-voice-block` `flex: 4 1 0`），上下兩區塊等高、各佔 4 份。版本：`css/special-member.css` `v=53`、`sw.js` CACHE_VERSION `nwapp-v873`。

> **2026-11-26**：長者簡易版（`special-member.html`）開啟內嵌模組頁（訪客登記／公設預約／水電繳費等）時的語音提示，由「看完請按最下面的回上一頁」改為「看完了請按左上角的回上一頁」，以符合實際按鈕位置（回上一頁按鈕位於面板標題列最左側、畫面左上角）。版本：`special-member.js` `v=50`、`sw.js` CACHE_VERSION `nwapp-v872`。

> **2026-11-26**：PWA（standalone）頁尾被 Android 系統導覽列遮住修正：Android 的 `env(safe-area-inset-bottom)` 常為 `0`，導致 PWA 模式下頁尾列（底部導覽／廣告列）貼齊畫面最底而被系統導覽列蓋住（瀏覽器模式因網址列撐開而正常）。於 `css/pwa.css` 的 `@media (display-mode: standalone)` 內，把 `.layout`／`.parcel-layout`／`.wrap`／`.v-page` 與 `body` 的 `padding-bottom` 由 `env(safe-area-inset-bottom)` 改為 `max(env(safe-area-inset-bottom), var(--wc-bottom-overlay, 0px), 1.5rem)`（`var(--wc-bottom-overlay)` 由 `js/pwa.js` 依 `visualViewport` 計算），確保 PWA 模式至少有 1.5rem 底部留白；瀏覽器模式不受影響。長者簡易版 `css/special-member.css` 的 `.sp-bar`／`.sp-home` 同值調整（原 `0.85rem` → `1.5rem`）。版本：`css/pwa.css` `v=5`、`css/special-member.css` `v=52`、`member.html` `v=18`、`special-member.html` `v=72`、`sw.js` CACHE_VERSION `nwapp-v871`。

> **2026-11-26**：住戶端 LOGO「連續快按 3 下重新整理頁面」：一般版（`member.html`，LOGO `#brandLogoReload`）與長者簡易版（`special-member.html`，LOGO `#spBrandLogo`）的 LOGO 連續快按 3 下（600ms 內累計，逾時歸零）→ `location.reload()`。`member.html` 的 LOGO 原以 `<a>` 連到外部網站（qailifeweb-h9keujwr.manus.space），依需求改為**單點不再開外部連結，僅連點 3 下才動作**（已移除外部連結）。版本：`member.js` `v=82`、`special-member.js` `v=49`、`member.html` `v=17`、`special-member.html` `v=71`、`sw.js` CACHE_VERSION `nwapp-v870`。

> **2026-11-26**：住戶端「大頭照連點 5 次切換版本」＋登入記住版本：一般版（`member.html`）大頭照（`#profileAvatarImg`／`#profileAvatarFallback`）連續點 5 次（2 秒內累計，逾時歸零）→ 立即切換到長者簡易版 `special-member.html`；長者簡易版（`special-member.html`）大頭照（`.sp-profile-photo-img`／`.sp-profile-photo-initial`）連續點 5 次 → 切換回 `member.html`。切換**不需登出再登入**，會直接跳頁並保留目前社區參數（`?c=`）。同時把選擇的版本寫入住戶文件 `users/{uid}.specialMode`（一般版 `false`／簡易版 `true`），沿用既有 `index.js` 的 `isSpecialResident()`／`residentHomeUrl()` 登入導向邏輯，因此住戶端**所有登入（含表單登入與已登入自動轉導）都會回到登出前所在的版本頁面**。版本：`member.js` `v=81`、`special-member.js` `v=48`、`member.html` `v=16`、`special-member.html` `v=70`、`sw.js` CACHE_VERSION `nwapp-v869`。

> **2026-11-26**：住戶版功能磚「清潔」按鈕整併：原本同時有「清潔通報」（`bulletin-clean.html`／`photo/a10.png`）與「通知清潔」（`clean-report.html`／`photo/k08.png`）兩個按鈕，現整併為一個——保留 `photo/a10.png` 圖示與原位置，名稱與內容改為「通知清潔」（連到 `clean-report.html`），移除 k08 的舊按鈕。同步更新系統後台預設：`js/system.js` 的 `defaultRowDButtons` 一併改為 `{ name: "通知清潔", icon: "photo/a10.png", url: "clean-report.html" }`。版本：`member.js` `v=80`、`system.js` `v=52`、`sw.js` CACHE_VERSION `nwapp-v868`。

> **2026-11-26**：對講來電「App 未開啟也能響鈴＋未接推播＋點擊前往通話紀錄」實作：
> (1) **未開啟時來電響鈴**：`sw.js` 新增背景響鈴機制 `startNwRing()`——收到對講來電推播（`data.callId` 且非未接）時，以 `setInterval` 每 6 秒重新 `showNotification`（`requireInteraction: true`、`renotify: true`、加強 `vibrate`、附「接通／拒接」按鈕），最多重複 9 次模擬持續響鈴；通知 tag 統一為 `intercom_call_{callId}`（同通來電只會有一則，避免疊通知）。
> (2) **未接後推播**：`functions/index.js` 新增 Firestore trigger `onCallUpdated`（`calls/{callId}` `onUpdate`）——僅在「`ringing` → `missed`/`ended`」且雙方皆未接聽（無 `status=="accepted"`、無 `answer.sdp`）時，對被叫方送出一則 `missed="1"` 的資料型推播（標題「QAi生活網｜未接來電」，`url` 指向 `callrecord.html?c=…&toRole=…`）。`sw.js` 收到 `missed==="1"` 時會**停止背景響鈴、關閉響鈴通知**，改顯示未接通知（tag `intercom_missed_{callId}`、`data.type="intercom-missed"`）。
> (3) **點擊前往通話紀錄**：`sw.js` `notificationclick` 依通知 `data.url`（未接通知即 `callrecord.html`）開啟對應頁面；並在點擊時 `stopNwRing(callId)` 停止響鈴。
> (4) **App 接手停止背景響鈴**：`member.js`／`admin.js`／`special-member.js` 的 `startIntercomRingtone()` 開頭對 Service Worker `postMessage({ type: "INTERCOM_RING_STOP" })`；`sw.js` `message` 監聽收到後呼叫 `stopNwRing("")`＋`closeNwRingNotifications("")`，避免 App 已顯示來電畫面時背景通知仍持續響。
> 版本：`functions/index.js`（新增 `onCallUpdated`）、`sw.js` CACHE_VERSION `nwapp-v867`、`admin.js` `v=459`、`member.js` `v=79`、`special-member.js` `v=47`。
> ⚠️ **部署提醒**：`functions/index.js` 與 `sw.js` 需重新部署才生效（`firebase deploy --only functions,hosting`）。

> **2026-11-26**：住戶版（`member.html`）右上角通話鈕未接來電泡泡修正（兩個問題）：(1) **未接數值不準（始終為 1）**：管理中心連續撥給住戶、住戶未接時，撥出方（管理中心）掛斷會把 `calls` 文件寫成 `status="ended"`，而住戶端泡泡的監聽查詢只取 `status=="missed"`，導致未接來電不計入。修正為比照 `admin.js` 邏輯：住戶端改以四個狀態分別訂閱 `missed`/`rejected`/`busy`/`ended`，合併後再以「是否已接聽」過濾（`status=="accepted"` 或文件存在 `answer.sdp` 者視為已接聽、不計入），即可正確反映真實未接數。(2) **讀取後未歸零**：`#btnNotificationBadge` 點開「通話紀錄」後不會清除。修正：住戶本人文件新增 `readCallIds` 已讀清單，與既有 `hiddenCallIds`（刪除隱藏）分開，`recomputeMemberIntercomMissedCount` 計數時同時排除「隱藏」與「已讀」；新增 `markMemberIntercomMissedAsRead()`，於 `openIntercomHistoryModal()`（點「通話紀錄」開啟時）先本機樂觀標記已讀並即時歸零，再以 `FieldValue.arrayUnion` 寫回 `readCallIds`，之後新進未接會重新累計。版本：`member.js` `v=78`、`sw.js` CACHE_VERSION `nwapp-v866`。

> **2026-11-25**：對講「住戶按呼叫、管理中心沒響」修復：根因是住戶端寫入 `calls` 文件的 `community` 欄位值與管理中心監聽查詢用的社區 ID 不一致（社區文件 **doc ID**（如 `oOo7WB8YSRo8FGcebLg6`）與文件內 **`id` 欄位值**（如 `jL3Iwdz2dE9Akr8D3Q8s`）不同）。當住戶端 `resolveActiveCommunityId()` 只比對 `id`/`username` 而無法比對 doc ID 時，會退化為 `first`（清單第一個社區）甚至 `default`，導致寫入的 `community` 不是自己的社區（寫 `default` 還會被 `calls` 建立規則的 `userCanAccessUserCommunity` 拒絕、且原程式碼無 `.catch` 而靜默失敗，住戶端一直停在「正在呼叫…」，管理中心永遠收不到）。修正：(1) `member.js` 社區清單映射新增 `docId`，`findCommunityRecordByKey` 與 `resolveActiveCommunityId`（URL `c`、localStorage 已存值）皆改為可依 `id` / `username` / `docId` 比對，並優先以住戶自身 profile 的 `community` 經 `resolveCanonicalCommunityId()` 正規化；(2) `intercomStartOutgoingToAdmin`（`member.js` / `special-member.js`）的 `calls` 寫入改為 `try/catch`，失敗時顯示「呼叫失敗，請稍後再試」並還原按鈕狀態；(3) 住戶端來電監聽的社區比對同步加入 `docId`（修復後台撥入住戶時的 community mismatch）。版本：`member.js` `v=76`、`special-member.js` `v=46`、`admin.js` `v=458`（管理中心 `resolveActiveCommunityId` / `findCommunityRecordByKey` 同步改為可依 `docId` 比對）、`sw.js` CACHE_VERSION `nwapp-v864`。

> **2026-11-25**：長者簡易版對講頭像與字級調整：(1) **頭像放大並改為 QAi Logo 圓形**：`.chatcall-avatar` 寬高由 88px 放大至 128px，維持 `border-radius: 999px` 圓形；`setIntercomPeerVisual` 新增 `defaultAvatar` 參數，無頭像時預設顯示 `logo.svg`（不再隱藏 img、不再顯示文字首字）；`ensureIntercomCallModal` 的 img 預設 `src="logo.svg"`。新增 `.chatcall-avatar.has-image .intercom-avatar-text { display: none; }` 避免文字覆蓋圖片。(2) **名稱改為「管理中心」**：`ensureIntercomCallModal` 預設 h2 文字、`openIntercomCallModal` 與 `resetIntercomStandby` 中的 `setIntercomPeerVisual` 呼叫的 `name` 由「社區後台」改為「管理中心」、`fallbackInitial` 改為「管」。(3) **加大所有字級**：名稱 22→28px、副標 14→18px、狀態 15→18px、計時器 15→24px、呼叫/掛斷按鈕 20→24px（尺寸 140×64→160×72）、通話紀錄/擴音按鈕 15→18px（96×44→112×52）。版本：html js `v=44`、css `v=50`、`sw.js` CACHE_VERSION `nwapp-v863`。

> **2026-11-25**：長者簡易版對講按鈕版面調整：(1) 按鈕分為兩行——第一行為主要操作「呼叫」「掛斷」，第二行為次要操作「擴音」「通話紀錄」（HTML 改為兩層 `.chatcall-actions-row`，`.chatcall-actions` 改為 `flex-direction: column`）。(2) 「呼叫」「掛斷」按鈕加大：移除 `small` class，新增 `.chatcall-btn.danger/.success` 樣式（min-height 64px、min-width 140px、padding 0 28px、font-size 20px）；「通話紀錄」「擴音」維持 `small`（96px × 44px、15px）。版本：html js `v=43`、`sw.js` CACHE_VERSION `nwapp-v862`。

> **2026-11-25**：長者簡易版對講「掛斷」按鈕修復：(1) **掛斷按鈕綁定時機提前**：原來 `hangupBtn.onclick` 在 `intercomStartOutgoingToAdmin` / `intercomAnswerIncomingCall` 中是在 `getUserMedia`、`createOffer`、`callDocRef.set` 等多個 `await` 之後才綁定，導致「正在呼叫…」期間點擊掛斷無反應。改為在 `ensureIntercomCallModal()` 之後立即綁定。(2) **掛斷後重置為待機狀態**：新增 `resetIntercomStandby(modal)` helper，掛斷後將狀態重置為「待命」、重新啟用「呼叫」按鈕、重置計時器、顯示面板（因 `ensureIntercomCallModal` 會重建 innerHTML 導致呼叫按鈕 onclick 遺失，需在 reset 中重新綁定）。(3) 遠端掛斷（`onSnapshot` 偵測 `ended`/`rejected`）後同樣呼叫 `resetIntercomStandby`，避免分頁空白。版本：html js `v=42`、`sw.js` CACHE_VERSION `nwapp-v861`。

> **2026-11-25**：長者簡易版對講改為**內嵌分頁內容區（非彈跳視窗）**：將 `member.js` 的完整對講實作移植到 `js/special-member.js`（ES5 風格），包含撥出給管理中心、來電接聽、聽筒/擴音切換、通話紀錄。「對講」按鈕改為呼叫 `openIntercomCallModal()`，將 `#intercomCallModal90`（含「社區後台」頭像、「待命」狀態、呼叫/掛斷/擴音/通話紀錄按鈕）透過 `openSheet({ node, title: "對講" })` 直接渲染到分頁內容區 `#spSheetBody`，不再使用 `.modal` 彈跳視窗或 iframe 載入 `chatphone.html`。`openSheet`/`hideSheet` 切換分頁時若偵測到 `#intercomCallModal90`，會呼叫 `cleanupIntercomActive({ updateStatus: "ended" })` 清理 WebRTC 連線。`special-member.css` 補齊 `.chatcall-*` 樣式（因 `special-member.html` 未載入 `pwa.css`）。`onAuthStateChanged` 中 `state.cid` 設定後啟動 `startMemberIntercomIncomingListener` 監聽來電。版本：html js `v=41`、css `v=49`、`sw.js` CACHE_VERSION `nwapp-v860`。

> **2026-11-25**：對講功能「來電接聽」實作：`chatphone.html` 新增完整接收端流程——(1) 來電監聽 `setupIncomingCallListener`：即時監聽 `calls` collection 中 `toUid=自己` 且 `status=ringing` 的文件；(2) 來電 UI：通話模態框新增「接聽」（綠）與「拒絕」（灰）按鈕，來電時隱藏掛斷按鈕、播放來電鈴聲；(3) `answerIncomingCall`：建立 WebRTC PeerConnection、設定 offer 為 remote description、取得麥克風、建立 answer 並寫回 `calls` 文件（`status=accepted`）、交換 ICE candidates（`offerCandidates`/`answerCandidates`）；(4) `rejectIncomingCall`：將 `status` 設為 `rejected`；(5) 接通後切換為「掛斷」按鈕、啟動通話計時器、監聽對方掛斷。管理員端與住戶端共用此接聽邏輯。

> **2026-11-25**：對講功能修正：住戶端（`special-member.html`）開啟 `chatphone.html` 時，聯絡人清單**只顯示管理中心（admin/community）帳號**，不再顯示其他住戶；通話 `toRole` 由 `resident` 改為 `admin`（住戶打給管理中心）。標題依身分動態顯示：管理員端顯示「住戶聯絡人」、住戶端顯示「管理中心」。

> **2026-11-25**：長者簡易版底部導覽列「通知」按鈕改為「對講」：點擊開啟 `chatphone.html`（Q 對講機），以 iframe 嵌入面板方式呈現；圖示改為電話圖示；包裹數量 badge 移至「功能」按鈕（因「我的包裹」在功能頁內）。同時新增「對講」語音指令（對講／對講機／呼叫）與語音回覆。`chatphone.html` 加入 SW precache 以支援離線。

> **2026-11-25**：長者簡易版 QR code 修復（第三版，最終）：(1) 將 `qrcode-generator@1.4.4` 函式庫下載為本機檔案 `js/qrcode-generator.js?v=1`，不再依賴 unpkg CDN（離線可用、PWA 快取）；(2) QR 產生改為使用函式庫內建的 `qr.createDataURL(4, 2)` 輸出 GIF base64 data URL；(3) **真正根因修正**：`resolveQrToken()` 在住戶 `qrToken` 為空時，需以 `<社區code>-A<unitNo>ADDT-<sub>` 動態組出 token，但部分社區（如「西北保全」）的 units 只有 `id` 欄位沒有 `unitNo`，導致 token 為空、QR 不出現。修正為 `unitNo = u.unitNo || u.id`，無 `unitNo` 時回退使用戶號 `id`。header 右上角與「我的資料」面板 QR 皆恢復顯示。

> **2026-11-25**：長者簡易版兩項調整：(1) 移除首頁「重要通知（請慢看）」卡片（`spNoticeCard`），相關 `parkNotice`、`noticeTitle`/`noticeText`/`noticeCount` 邏輯一併移除，包裹數量仍顯示在底部導覽「通知」鈕的 badge；(2) 底部導覽「首頁」按鈕改為直接關閉所有面板並清空堆疊回到首頁，不再只退一層面板。

> **2026-11-25**：長者簡易版 QR code 修復：原本依賴外部 `api.qrserver.com` 產生 QR 圖片，該服務可能被擋或載入失敗導致 QR 不出現。改為引入 `qrcode-generator@1.4.4` 函式庫，於客戶端直接產生 SVG 格式的 QR code（header 與「我的資料」面板皆同），離線可用、不需外部 API；僅在函式庫未載入時才回退到外部服務。

> **2026-11-25**：長者簡易版三項調整：(1)「功能」頁移除「水電繳費」按鈕；(2) 服務磚標題 `.sp-tile-label` 字級放大為 `clamp(1.2rem, 5.2vw, 1.55rem)`；(3) 面板新增「返回堆疊」機制：從「功能」頁進入「我的包裹」等子頁後，按「回上一頁」會回到「功能」頁，而非直接關閉回首頁（支援按鈕與瀏覽器返回鍵）。

> **2026-11-25**：長者簡易版縮小功能面板（首頁以外頁面）的 header 高度：`.sp-sheet-hd` padding 由 `0.8rem 1rem` 改為 `0.5rem 0.8rem`；標題 `.sp-sheet-title` 字級由 `1.7rem` 改為 `1.35rem`；返回／朗讀按鈕由 `3.6rem×3.6rem` 縮為 `2.8rem×2.8rem`，圖示由 `2rem` 縮為 `1.5rem`。

> **2026-11-25**：長者簡易版首頁副標題字體放大：日期星期（`.sp-info-copy strong`）與三大按鈕副標題（`.sp-sos-copy span`、`.sp-notice-btn-copy span`、`.sp-mic .sp-tool-copy > span`，含「緊急連絡」「看社區公告」「準備中」等）字級由 `clamp(0.82rem, 3vw, 0.98rem)` 提升為 `clamp(1.05rem, 3.6vw, 1.3rem)`；`max-height:700px` 情境同步放大。

> **2026-11-25**：長者簡易版首頁字體放大：SOS／通知／語音說話三大按鈕標題（`.sp-sos-copy strong`、`.sp-notice-btn-copy strong`、`.sp-mic .sp-tool-copy strong`）與時鐘（`.sp-info-label`）字級由 `clamp(1.45rem, 5.2vw, 1.8rem)` 提升為 `clamp(1.8rem, 6.5vw, 2.2rem)`；`max-height:700px` 情境同步放大。

> **2026-11-25**：長者簡易版 header 微調：社區／戶號標籤（`.sp-greet-unit`）左側改為與 logo 圖示及問候語切齊同一左緣（移除原內縮）。

> **2026-11-25**：長者簡易版 header 佈局調整（依設計圖）：社區／戶號標籤（`.sp-greet-unit`）移至品牌列下方並內縮對齊「QAi生活網」文字起點；問候語（`.sp-greet-tip`）與住戶姓名（`.sp-greet-name`）改為同一列左右分開顯示（問候語靠左、姓名靠右）。

> **2026-11-25**：長者簡易版問候列調整：社區／戶號標籤（`.sp-greet-unit`）移至問候語下方獨立一行顯示；問候語改為依時段顯示（00-03「很晚囉！該睡覺了。」、03-06「還沒天亮！再睡一下。」、06-09「早安！來做運動身體好。」、09-12「上午好！今天該做什麼事呢？」、12-15「午安！吃飽沒？」、15-18「下午囉！來點下午茶。」、18-21「晚上好！今天過的好嗎？」、21-24「晚安！祝您有個好夢。」），並隨時鐘每秒檢查跨整點自動更新。

> **2026-11-25**：長者簡易版語音撥打電話改為「直接撥出、不需再按按鍵確認」：語音辨識到「請打電話給○○」等指令的同步脈絡中立即執行 `tel:` 撥號（聯絡人電話與管理中心電話皆同），不再等待語音回覆播完才撥，減少瀏覽器彈出確認的機會。

> **2026-11-25**：修正上一版頁尾列過高的問題：頁尾底部留白改為只在 PWA standalone 模式套用（`@media (display-mode: standalone)`），瀏覽器模式維持原本高度；PWA 模式仍以 `max(env(safe-area-inset-bottom), 0.85rem)` 避免被 Android 系統導覽列遮住。

> **2026-11-25**：修正長者簡易版 PWA 在 Android 手機上「頁尾底部導覽列被系統導覽按鈕列遮住」的問題：`.sp-bar` 與 `.sp-home` 的底部 padding 由 `env(safe-area-inset-bottom)` 改為 `max(env(safe-area-inset-bottom), 0.85rem)`（Android 上 safe-area 常為 0，改用最小保證值讓導覽列圖示不被系統列蓋住）。

> **2026-11-25**：長者簡易版「我的資料」卡版面調整：大頭照與 QR code 同列，姓名／社區／戶號等資料文字改為另起一行（佔滿整列）顯示；「電話設定」清單項目的姓名／暱稱／電話文字加上自動換行（`overflow-wrap`／`word-break`），避免長字串與編輯／刪除按鈕重疊。

> **2026-11-25**：長者簡易版「個人」面板新增「電話設定」按鈕，按下開啟 90% 版面彈窗，可新增／編輯／刪除常用電話（姓名、暱稱、電話號碼），資料存在本機裝置（localStorage）；並整合小Q語音服務：說「請打電話給○○」等相似句時，會比對清單中的姓名或暱稱並直接撥出該筆電話，未命中則沿用管理中心電話。

> **2026-11-25**：長者簡易版「我的資料」個人資料卡新增顯示大頭照與 QR code：大頭照優先取住戶資料（`avatarDataUrl`／`avatar`）、其次取登入帳號頭像，皆無則顯示姓名首字；QR code 於開卡後非同步解析住戶 QR token 後顯示。

> **2026-11-25**：長者簡易版的全螢幕面板（我的資料／公告／包裹等）在標題左側新增「回上一頁」圓形圖示按鈕，一按即關閉面板（與瀏覽器返回鍵、底部導覽一致），並同步語音報讀「回上一頁」。

> **2026-11-25**：長者簡易版「個人」面板的字體調整由「字體縮小」單顆按鈕改為固定三種尺寸「小／中／大」（90%／100%／110%），點選即套用並標示目前選取（語音報讀「字體改成大／中／小」）；舊版 4 段（1／1.15／1.32／1.5）的已儲存設定會自動對應到最接近的新尺寸。

> **2026-11-25**：長者簡易版改善「小Q」喚醒詞反應慢、要喊多次的問題：常駐語音改用「即時草稿（interim results）」在聽到「小Q」的瞬間就先喚醒（不再等整段講完才判定），並抓取同一句後續指令；喚醒詞容錯新增常見同音誤判（小丘、小秋）；辨識中斷後的重啟等待由 600ms 縮短為 250ms，減少漏聽；關閉語音彈窗後一律恢復常駐收音（原本只在開啟前有收音時才恢復，導致喚醒詞有時整段失效）。

> **2026-11-25**：長者簡易版小Q語音新增「詢問地圖資訊」：說「附近水電行」「附近有沒有藥局」「帶我去超商」「哪裡有郵局」「地圖」等，會辨識地點關鍵字（水電行／便利商店／藥局／診所／醫院／餐廳／早餐店／超市／菜市場／銀行／郵局／加油站／五金行／機車行／停車場／公園等），在語音彈窗回覆下方提供一顆「開啟地圖看○○」按鈕，按下會以 Google 地圖搜尋附近該地點；未講明確地點時會提示可以怎麼問。

> **2026-11-24**：長者簡易版小Q語音大幅擴充可回覆內容：天氣可分辨「今天／明天／後天／大後天／未來三天」（修正問明天卻回今天的問題，並加入今日高低溫）；新增問候、道謝、再見、你是誰、求助、我的戶號／社區等對話；問「電話幾號」改為報號碼而非撥號；聽不懂時不再只回「沒聽清楚」，會複述聽到的內容並提示可用說法。

> **2026-11-24**：長者簡易版語音報讀改為自動挑選「台灣中文女聲」：優先選 zh-TW 女聲（Edge Online Natural 的曉臻／曉雨、Windows 的雅婷／涵涵、Chromium 的 Google 國語（臺灣）、Apple 的 Mei-Jia 等），並排除男聲；語音清單為非同步載入，載入完成會自動重挑。

> **2026-11-24**：長者簡易版語音彈窗的「您說的話」與「回覆」改為逐段顯示，每一段獨立成塊並在左側標記時間（HH:MM:SS）；查詢中等過場訊息以淡色顯示、不列入紀錄。

> **2026-11-24**：長者簡易版語音彈窗標題由「語音說話」改為「我是小Q」；開啟彈窗時的語音提示音統一改為「我是小Q，有什麼能幫您的?」（不論按按鈕或說喚醒詞）。

> **2026-11-24**：長者簡易版新增語音喚醒詞「小Q」：在頁面上說「小Q」（或「嗨小Q」「你好小Q」）會自動彈出語音說話彈窗並回覆提示音「我是小Q，有什麼能幫您的?」後開始收音；若同一句同時帶有指令（例如「小Q看公告」）會直接執行該指令。

> **2026-11-24**：長者簡易版「語音說話」按鈕開啟收音時，文字顏色由深紅（在深藍底上幾乎看不見）改為淺粉紅 `#ffd9de`，主標與副標皆提高可讀性。

> **2026-11-24**：長者簡易版「語音說話」擴充可回覆的指令：新增「首頁」「功能」「通知」「個人」四個頁面切換（說「回首頁」「功能」「通知」「個人」），以及「撥打電話」（說「打電話」「撥電話」會撥打管理中心電話，號碼優先取住戶自訂號碼、其次取社區設定，未設定則以語音提示）。「通知」原本歸在「公告」，現獨立對應到「通知」頁。

> **2026-11-24**：長者簡易版今日日期／時間卡加上白色外框（`2px solid #fff`），其餘佈局與字級維持與首頁三大按鈕一致。

> **2026-11-24**：長者簡易版今日日期／時間卡的佈局與字級改為與首頁三大按鈕（SOS／通知／語音說話）一致：相同內距、間距、圓角、圖示圈尺寸與主副標字級，並移除白色外框。

> **2026-11-24**：長者簡易版「語音說話」新增生活問答：說「現在幾點」「今天幾號」會直接播報時間／日期；說「今天天氣如何」「會不會下雨」會查詢 Open-Meteo 天氣（先取定位、失敗改用台北），並在彈窗下區塊顯示與播報「天氣狀況＋氣溫＋體感溫度」。此類問答不會開啟任何功能。

> **2026-11-24**：長者簡易版新增「語音說話」彈窗：按下首頁「語音說話」按鈕會開啟 90% 版面彈窗並同步開始錄音；彈窗分上下兩區塊，上區塊即時記錄使用者說的話，下區塊顯示回覆內容並同步語音播出。回覆採關鍵字比對，比對到功能（包裹／公告／訪客／公設／水電／SOS／字級／登出等）會在播報後自動開啟該功能（先關閉彈窗再執行，避免瀏覽器歷史堆疊錯亂）。

> **2026-11-24**：長者簡易版新增「按下即語音報讀」：底部導覽（首頁／功能／通知／個人）、首頁三大按鈕（SOS／通知／語音說話）、品牌列（Logo 與「QAi生活網」）、住戶 QR code（報讀「QR code」）、社區戶號標籤（報讀「社區名稱＋戶號之＋子戶號」）、今日日期時間卡（報讀「現在時間＋現在日期」）皆會在按下時以語音提示。

> **2026-11-24**：長者簡易版住戶 QR code 改為固定顯示於 header 右上角（絕對定位、不佔版面、不影響原有列高與布局）；QR 由白底黑碼改為「透明底白碼」（`filter: invert(1)` 反相後，於容器層用 `mix-blend-mode: screen` 讓黑色底與 header 背景混合成透明）。
> **2026-11-24**：長者簡易版問候區上方新增顯示本人 QR code 圖片（未自訂時採動態預設碼 `<社區編號>-A<戶號編號>ADDT-<子戶號>`）。
> **2026-11-24**：修正住戶 QR code 預設碼顯示：舊版預設碼 `A000ADDT` 視為未設定，改顯示動態預設碼；儲存預設碼時寫入空值以維持動態（戶號編號或子戶號變更會自動同步）。
> **2026-11-24**：住戶帳號的「QR code碼」預設改為 `<社區編號>-A<戶號編號>ADDT-<子戶號>`（動態預設，不覆蓋已自訂的值）；後台「編輯QR code」視窗與住戶App個人資料 QR 皆套用（例：A001 社區、戶號編號 001、子戶號 3 → `A001-A001ADDT-3`）。
> **2026-11-24**：長者簡易版首頁三大按鈕（SOS／通知／語音說話）的字級、圖示、padding 與行距調小，避免文字超出按鈕圓角邊界；新增短螢幕高度（≤700px）媒體查詢進一步縮放。
> **2026-11-24**：社區後台新增「戶號編號」系統：以「戶號」為主，同一社區內編號不重複，同一戶號的所有子戶號共用同一編號；第一戶預設編號「001」且可修改。設定位置在「戶號資料設定（戶號列表）」，住戶造冊列表與 Excel 匯出皆顯示「戶號編號」。
> **2026-11-24**：長者簡易版頂部日期卡加上白色線框。
> **2026-11-24**：長者簡易版頂部日期卡的造型與內部擺設改為與首頁 SOS 按鈕一致（紅色漸層圓角卡、圓形圖示圈、主標＋副標排列）。
> **2026-11-24**：長者簡易版頂部日期卡的即時時間字級放大，與首頁 SOS 按鈕主標同級。
> **2026-11-24**：長者簡易版頂部日期卡改為顯示即時時間「HH：MM：SS」（字級與日期相同），日期與星期改為同一行並列。
> **2026-11-24**：長者簡易版首頁移除「社區天氣」資訊卡，頂部資訊列只保留「今天日期」（改為單欄）。
> **2026-11-24**：長者簡易版 SOS 確認彈窗的圖示由 🆘 改為紅字「SOS」。
> **2026-11-24**：長者簡易版首頁 SOS 按鈕在「SOS」下方加上副標「緊急連絡」。
> **2026-11-24**：長者簡易版首頁三個大按鈕（SOS／通知／語音說話）統一樣式與字級（同尺寸圖示圈、同主標／副標字級，僅底色不同：紅／琥珀／藍）。
> **2026-11-24**：長者簡易版首頁改為由上至下三個大按鈕「SOS／通知／語音說話」，依畫面高度自動等高填滿一頁（不再捲動）；「通知」按鈕開啟通知面板（重要通知卡＋社區公告）。
> **2026-11-24**：長者簡易版首頁移除「字體放大」卡片（字級調整改由「個人」面板／語音指令操作），輔助功能改為單欄排列。
> **2026-11-24**：長者簡易版首頁將「緊急求助（SOS）」卡片與「輔助功能（語音／字體）」區塊互換位置，SOS 卡改到最上方。
> **2026-11-24**：長者簡易版將首頁「重要通知」卡片移至「通知」面板（面板開啟時動態搬入），通知面板呈現「重要通知卡＋社區公告列表」；卡片點擊行為沿用包裹／公告。
> **2026-11-23**：長者簡易版將首頁「常用服務」區塊移至「功能」面板（面板開啟時動態搬入），首頁不再顯示該區塊。
> **2026-11-23**：長者簡易版面板頁尾改為顯示同一條底部導覽「首頁／功能／通知／個人」（按「首頁」即關閉面板返回首頁），取代原本的「回上一頁」按鈕。
> **2026-11-23**：長者簡易版底部導覽改為「首頁／功能／通知／個人」，並於按下導覽鈕時加上對應文字的語音提示。
> **2026-11-23**：長者簡易版首頁改版，新增個人資訊／日期卡、語音與字級控制、緊急求助、包裹通知摘要及底部導覽；既有住戶服務入口保留於可捲動區。
> **2026-11-23**：長者簡易版首頁改用 QAi 標誌，姓名移至社區／戶號列右側。
> **2026-11-23**：長者簡易版首頁品牌標誌改為引用 `logo.svg`，並以橫式底板完整呈現；緊急求助卡文字簡化為「SOS」。
> **2026-11-23**：長者簡易版品牌圖示底板改為 1:1；首頁朱紅色系（主色／hero／底部導覽選取色）統一改為與 SOS 按鈕相同的紅色系。

---

## 🏗️ 系統角色權限

| 角色代號 | 角色名稱 | 主要權限與使用場景 | 預設入口頁 |
|---|---|---|---|
| **Admin** | 系統管理員（平台端）| 跨社區總管理、建立/停用社區、指派社區後台管理員、模組啟用開關、全域系統設定 | `system.html`（系統社區設定）|
| **Staff** | 社區後台/管理員（管委會 / 總幹事 / 秘書）| 單一社區後台全功能：住戶造冊、包裹登記、訪客管理、公告發布、設施/停車/活動後台、歷史影片管理 | `admin.html`（社區 APP 後台）|
| **Resident** | 住戶 | 社區前台：看公告、領包裹、預約設施/停車、訪客邀請、看區大直播、SOS 呼叫、繳費（未來） | `member.html`（住戶前台）|
| **Visitor** | 訪客（不需登入）| 訪客自助登記（警衛廳平板或 QR Code 掃描），完成即自動通知住戶 | `visitor.html`（訪客登記）|

---

## 📊 功能開發進度總覽（18 項核心 + 3 項特殊）

| 類別 | 完成狀態 | 數量 | 項目編號 |
|---|---|---|---|
| 18 項核心功能 | 🏁 已完成 | 10 項 | 1、2、3、4、5、7、15、17、18 |
| 18 項核心功能 | 🚧 部分完成 | 1 項 | 13 |
| 18 項核心功能 | 📝 未完成 | 7 項 | 6、8、9、10、11、12、14、16 |
| 特殊功能 | 🏁 已完成 | 3 項 | S1、S2、S3 |
| **合計** | **整體完成度** | **13.5 / 21** | **≈ 64%** |

---

## ✅ 18 項核心功能（依 QAi 官方定義編號）

---

### 🏁 1. 包裹郵件（已完成）
> 社區收發包裹、郵件全數位紀錄，解決紙本登記遺失、找包裹慢、住戶領取通知即時化。
- **頁面**：`parcel.html?v=8`
- **對應 JS**：`js/parcel.js?v=17`、**CSS**：`css/parcel.css?v=3`
- **社區後台（總幹事/保全端）功能**：
  - ✅ 快速登記：掃描 QR / 手輸「戶號或手機」+ 選配送業者（新竹/7-11/郵局/蝦皮/全家…）+ 託運單末碼 + 包裹照片
  - ✅ 一鍵通知：住戶即時收到推播 / App 通知（有包裹待領取）
  - ✅ 領取簽收：掃描住戶 QR Code 快速簽收 / 或手動輸入領取人與時間
  - ✅ 查詢篩選：未取 / 已取 / 逾期 7 天 / 依日期區間 / 戶號 / 託運單 快速搜尋
  - ✅ 歷史永存：所有包裹進出紀錄永久保存，可後台匯出
- **住戶端功能**：
  - ✅ 我的包裹分頁：「待取包裹」（紅色數字 badge 提醒）/「已取紀錄」
  - ✅ 到件通知推播：圖片 + 編號 + 存放位置（警衛台/管理室）
  - ✅ 住戶專屬 QR Code 快速領取：保全掃描 QR 免輸入戶號
  - ✅ 逾期未取自動提醒：超過 N 天自動推播 + 清單紅色標註

---

### 🏁 2. 訪客紀錄（已完成）
> 無紙化訪客登記、數位管控訪客紀錄，隨時掌握社區人員進出軌跡。
- **頁面**：`visitor.html`（訪客端自助登記）+ `visitor-resident.html?v=8`（住戶端主動邀請）
- **對應 JS**：`js/visitor.js` + `js/visitor-resident.js?v=5`
- **訪客自助登記（警衛廳 / 手機掃描 QR 開啟）**：
  - ✅ 免登入流程：選擇社區 → 輸入受訪住戶戶號/手機/姓名 → 訪客基本資料（姓名、手機、到訪人數、車牌號碼選填）
  - ✅ **強制現場自拍**：必須現場拍照（禁止上傳舊照片）確保訪客本人真實到訪
  - ✅ 自動通知住戶：登記完成後即時推播 + 訪客證 QR Code 畫面供警衛核對
- **住戶端主動邀訪**：
  - ✅ 建立邀請單：訪客姓名/手機/到訪日期時段/停留天數/車牌
  - ✅ 產生**邀請連結 + QR Code**：直接 LINE/簡訊 轉發給訪客，訪客點擊後免填資料快速完成登記
  - ✅ 歷史訪客查詢：所有歷史來訪、次數統計、一鍵重複邀請（免重填資料）
- **社區後台管理**：
  - ✅ 訪客紀錄總表：日期/戶別/訪客/停留期間/車牌 全欄位篩選匯出
  - ✅ 異常標註：訪客未在預計離開時間離開 → 自動提醒保全

---

### 🏁 3. 住戶造冊（已完成）
> 社區住戶數位造冊，並精準記錄住戶類型（所有權人 / 承租人 / 住家 / 店面）。
- **後台頁面**：`admin.html?v=7` 住戶管理模組
- **對應 JS**：`js/admin.js?v=178`
- **後台功能**：
  - ✅ 住戶清單 CRUD：新增 / 編輯 / 停用 / 刪除 住戶資料
  - ✅ 完整欄位：姓名、手機、Email、戶號（棟別 + 樓層 + 戶號）、住戶類型（所有權人 / 承租人 / 店面 / 廠商）、頭像、緊急聯絡人
  - ✅ 帳號權限控管：啟用/停用帳號、變更密碼、變更角色（住戶 ↔ 社區後台人員）
  - ✅ 審核住戶申請：住戶自行在登入頁「申請帳號」（status=pending）→ 後台核准才啟用，避免閒雜人
  - ✅ 住戶匯入：支援清單批次匯入（未來可加強 CSV 匯入）
  - ✅ 條件篩選：依住戶類型、棟別、樓層、狀態（啟用/停用/待審核）快速搜尋
- **住戶端**：
  - ✅ 個人資料編輯：頭像、姓名、手機、密碼變更
  - ✅ **住戶專屬 QR Code 顯示**（特殊功能 #S2，應用於包裹 / 訪客 / 報到）

---

### 🏁 4. 設施預約（已完成）
> 社區內各項公共設施或教室預約功能，解決預約登記混亂、時段衝突、臨時取消困擾。
- **頁面**：`facility.html?v=8`
- **對應 JS**：`js/facility.js?v=7`
- **社區後台功能**：
  - ✅ 設施 CRUD：建立設施名稱（KTV / 閱覽室 / 健身房 / 會議室 / 廚藝教室…）、圖片、容納人數、收費金額、開放時段、預約規則（最長預約時數、提前取消時限）
  - ✅ 開放對象：全住戶 / 特定棟 / 特定住戶類型
  - ✅ 預約總管理：查看所有預約、強制取消、登記違約
- **住戶端功能**：
  - ✅ 設施圖卡導覽：依分類瀏覽 + 設施照片與簡介
  - ✅ 行事曆選時段：選日期 → 即時顯示空閒 / 已被預約時段 → 一鍵預約
  - ✅ **自動時段衝突預防**：已被預約時段自動鎖定，無法重複預約避免爭執
  - ✅ 我的預約：即將到來 / 歷史 / 取消預約（符合規則範圍內）
  - ✅ 違約次數機制：取消次數超標 → 後台可設定暫停預約權限
  - ✅ （整合特殊功能 S3 住戶點數）：可設定預約設施需扣點、違規倒扣點

---

### 🏁 5. 公告系統（已完成）
> 包含「社區園地、財務報表、會議紀錄、修繕報告」等圖片、PDF 公告功能，全面取代紙本公告欄。
- **頁面（四類公告各有獨立頁 + 住戶前台入口）**：
  - 社區園地：`bulletin-community.html?v=9`（JS：`bulletin-community.js?v=5`）
  - 財務報表：`bulletin-finance.html?v=9`（JS：`bulletin-finance.js?v=5`）
  - 會議紀錄：`bulletin-meeting.html?v=9`（JS：`bulletin-meeting.js?v=5`）
  - 修繕報告：`bulletin-repair.html?v=9`（JS：`bulletin-repair.js?v=5`）
- **共用後台發布架構（admin.html）**：
  - ✅ 公告 CRUD：分類、置頂（永遠顯示在最上方）、標籤、**預約發布時間**
  - ✅ 發布對象：全住戶 / 特定棟別 / 特定住戶（例：只有 A 棟住戶能看到 A 棟電梯維修公告）
  - ✅ **多附件上傳**：PDF 正式文件 + JPG/PNG 圖片，可多檔
  - ✅ PDF 線上檢視器：`pdf-viewer.html` + `pdf-viewer.js`，住戶不需下載 PDF 直接閱讀
  - ✅ 強制已讀：重要公告（例：管委會開會通知）可設定「住戶必須閱讀才消失提醒 badge」
- **住戶端閱讀**：
  - ✅ 四類公告獨立分頁、置頂優先排序、日期最新優先
  - ✅ 內文圖文並排支援
  - ✅ 關鍵字搜尋 + 日期區間篩選
  - ✅ 留言 / 按讚互動（社區園地可開啟互動功能）

---

### 📝 6. 公司支援（未完成）
> 社區可向 QAi 平台總部 / 合作公司申請人力、各項開會設備、空拍機值勤 等服務。
- **頁面**：未建立（建議 `company-support.html`）
- **未來產品規格（待開發）**：
  - 📌 申請單類型：
    1. **人力支援申請**：臨時保全 / 活動服務人員 / 打掃人力 → 選擇日期時段 / 人數 / 需求說明
    2. **開會設備租借**：投影機 / 大電視牆 / 麥克風音響 / 電子白板 / 視訊會議設備
    3. **空拍機值勤申請**：社區公共設施檢查（外牆漏水、公共區域）、活動空拍記錄、夜間巡邏
  - 📌 申請流程：社區後台送出申請 → QAi 總部審核 → 報價單 → 社區確認 → 派遣 / 出貨 → 完成簽收
  - 📌 申請歷史：所有歷史申請單狀態追蹤、報價留存、滿意度回饋
  - 📌 提醒：審核通過 / 出貨 / 到點 自動推播通知

---

### 🏁 7. 綠色停車（已完成）
> 將社區住戶閒置的停車位開放給其他住戶或臨時訪客使用，提升停車位使用率（綠能共享概念）。
- **頁面**：`parking.html?v=8`
- **對應 JS**：`js/parking.js?v=30`
- **社區後台功能**：
  - ✅ 車位造冊：建立車位編號、類型（一般/專用/充電樁/身障）、樓層位置、月租費、費率設定
  - ✅ 車位分配合約：指派給住戶、合約起訖日期、續約、解約
  - ✅ 車主車牌登記：每台車位可綁多組車牌
  - ✅ 閒置共享開關：住戶可自行設定「我的車位週一至週五 09:00-18:00 開放共享」
  - ✅ 訪客臨停管理：訪客車牌登記、時段、收費
  - ✅ 停車進出紀錄：所有進出時間、車牌、住戶/訪客 篩選匯出
- **住戶端功能**：
  - ✅ 我的車位：合約狀態、繳費狀態、續約申請
  - ✅ **閒置車位共享設定**：勾選時段開放給其他住戶預約 → 賺取「住戶點數 (S3)」
  - ✅ 預約共享車位：搜尋目前空閒車位 → 依時段預約、付費 / 扣點
  - ✅ 訪客臨停邀請：登記訪客車牌 + 時段 → 訪客進場不被擋
  - ✅ 停車位即時狀態圖：顏色標示（空閒綠、占用灰、充電藍、身障黃）
  - ✅ 停車收益：住戶共享車位所得點數 / 金額 累計查詢
- **車牌辨識子模組（v299 新增 / v300 強化 / v301 台灣車牌規則 / v302 辨識率急難 / v303 Tesseract 極致參數 / v304 穩健救援 / v305 數字救援 / v306 減法穩定版 / v307 評分優化版 / v308 退回 v304 穩定基礎）**：
  - **頁面**：`parking-view.html?v=10`
  - **對應 JS**：`js/parking-view.js?v=10`
  - ✅ 即時攝影機辨識：調用手機/平板前後鏡頭，含掃描框動畫、擷取裁切、前後鏡頭切換
  - ✅ **v301 升級：台灣車牌 13 種格式完整驗證**（汽車 5 款 + 重機 4 款 + 一般機車 3 款）
    - 汽車新型 `XXX-YYYY` / 舊型 `XX-YYYY`、`YYYY-XX`、`ZZ-YYYY`、`YYYY-ZZ`
    - 重型機車新型 `XXX-YYYY` / 舊型 `XX-YY`、`XX-YYY`、`XX-YYYY`
    - 一般機車新型 `XXX-YYYY` / 舊型 `XXX-YYY`、`ZZZ-YYY`
    - （X=英文字母, Y=數字, Z=英數混合）
  - ✅ **v301 升級：圖像預處理 4 層 pipeline**（大幅提升 OCR 成功率）
    - ① Rec.709 灰階轉換 → ② 頭尾 1% 自動對比拉伸 → ③ Otsu 自動門檻二值化 + 智慧反轉黑白 → ④ 雙線性 2x 放大 + Laplacian 銳化
  - ✅ **v301 升級：Tesseract 字元白名單 `A-Z0-9-`**（排除所有標點/中文字元，直接消滅一半雜訊）
  - ✅ **v305 數字救援：OCR 誤辨字典大幅擴充 + 數字自身相似表**
    - 字母區新增：`3→E`（數字 3 看成 E）
    - 數字區新增 6 組字母→數字：`A→4, H→4, E→3, F→3, Y→7, P→9, R→9`
    - 數字自身相似替換（多路徑候選）：`0↔6/8/9, 3↔8/5, 5↔3/6/8, 6↔0/5/8, 8↔0/3/5/6/9, 9↔0/8/4, 2↔7, 7↔2/1`
  - ✅ **v305 數字救援：位置型別評分加分機制**（數字位是數字 +3 / 字母位是字母 +2 / 反之扣分；解決「英文 OK 數字差」症狀）
  - ✅ **v305 數字救援：applyCorrectionByRule 二階遞迴校正**（最多 2 輪直到穩定，解決一階校正遺漏的字元）
  - ✅ **v306 減法穩定版（解決 v305 更糟的致命倒退）**：
    - ① **混合區 [A-Z0-9] 停用 OCR_CORRECT_ALNUM 單向校正：v305 字典新增 A→4/P→9 等，在 ZZ 混合格式把合法字母 A/P 強轉成 4/9 造成全錯
    - ② **位置型別評分改「只扣分不加分」**：v305 的滿分 +18 加分膨脹，雜訊候選憑型別正確就超過真實車牌；現在型別錯誤才扣、正確不獎勵
    - ③ **暫關閉 generateDigitSimilar 多路徑候選**：與型別加分併用時排序混亂，回到 v304 3 個候選穩定基礎
  - ✅ **v307 評分優化版（解決 v306 仍「一樣差或更糟」的致命評分漏洞）**：
    - ① **scoreTypeBonus 只對 corrected（校正後候選）套用，不對 byRule/fp（未校正候選）扣分**：v306 對未校正候選重扣型別錯誤，導致 v304 本來可勝出的 byRule 被雜訊候選打敗
    - ② **estimateEdits 半分優惠擴充 DIGIT_SELF_SIMILAR（3↔8、6↔0 等）**：之前只算 OCR_CORRECT_ALNUM，數字自身相似算 1 分現在改 0.5（每個相似字多 +1 分）
    - ③ **edits 扣分權重 -2.5 → -2.0（再放寬 20%）**：給 OCR 相似字校正更多宽容，避免少數校正錯誤就大幅落後
  - ✅ **v308 退回 v304 穩定基礎（解決 v307「完全未偵測到」的昇級災難）**：
    - ① **全面撤銷 v305~v307 所有評分加減法（scoreTypeBonus 完全不呼叫）**：連續 4 版加減法實驗，評分鏈從 v304 簡單公式增加 12+ 分支，任何邊界都可能把 best.score 壓到 <20 造成全軍覆沒；乾淨回到 v304 驗證過的正向公式（match.score - edits×2.5 + ocrConf×0.40 + pipeline 加權 + 車種 +6）
    - ② **撤銷 v307 estimateEdits DIGIT_SELF_SIMILAR 半分擴充**：v307 把 3↔8 / 6↔0 等非校正的相似字也算 0.5 分，等於鼓勵更多數字錯誤；回到 v304 只用 OCR_CORRECT_ALNUM（有明確校正規則的才算半分）
    - ③ **edits 扣分權重 v307 -2.0 → 恢復 v304 -2.5**：v304 是最後一次正向回饋（「有改善但仍待加強」），保守穩定優先
    - ④ **Score Floor 20 → 10 雙保險**：v307 症狀是「完全未偵測到符合台灣車牌格式的字串」，極低門檻 10 分（TW_RULES perfect 最低 88，10 分幾乎是有候選就過）確保不會再有全軍覆沒；fallback 的 formatPlate 候選 score=10 也剛好通過 floor
  - ✅ **v301 升級：OCR 誤辨自動校正**（依格式欄位屬性決定校正方向）
    - 字母區：`0→O, 1→I, 2→Z, 3→E, 4→A, 5→S, 6→G, 7→T, 8→B, 9→Q`
    - 數字區：`O/Q/D→0, I/L→1, Z→2, E/F→3, A/H→4, S→5, G→6, T/Y→7, B→8, P/R→9`
  - ✅ **v304 穩健救援版（解決 v303 全無輸出的致命倒退）**：
    - ① **PSM 回到 7（SINGLE_LINE）**：v303 PSM 8 太過極端完全無輸出；PSM 7 單行文字對車牌最穩健
    - ② **4x 放大回到 2x**：v303 4x 放大造成記憶體暴增逾時、畫質鋸齒化；2x 對 1080p 裁切輸出是 Tesseract 舒適區 (30-50px)
    - ③ **Whitelist 加回 `-`**：v303 移除 dash 造成 OCR 輸出混亂；保留 dash 作為合法字元，同時 `tryAllDashes/formatPlate` 仍事後嘗試插入各種位置補強
    - ④ **Score Floor 40 → 20**：v303 門檻過高把所有候選都擋掉；現在只把超低分（<20）視為失敗，低信心但合理的候選仍會顯示讓使用者確認
    - ⑤ **裁切放寬**：`crop 0.30/0.70/0.12/0.88 → 0.24/0.76/0.08/0.92`，車牌位置偏上/偏下也不會被切掉
    - ⑥ **管線順序回到 original 優先**：`[original, enhance2x, bw, gray]`，原圖辨識當第一防線最穩健；提早中斷門檻維持 90
    - ⑦ **保留 v303 評分放寬**：`edits * 2.5`（v301 是 -6，放寬 58%）、車種加成 `+6`、OCR 信心度加權 `0.40`、pipeline 加權 `enhance2x=5/original=3/bw=2/gray=0`
  - ✅ **v302 急難修復：根因 1——補回 `original` 原圖辨識管線**（v301 僅辨識 3 種預處理，漏掉原圖 fallback）
  - ✅ **v302 急難修復：根因 2——PSM 6 → PSM 7**（v303 短暫升 8 後證實太極端，維持 7）
  - ✅ **v302 急難修復：根因 3——編輯距離扣分 -6/字 → -3.5/字**（v304 再降為 -2.5）
  - ✅ **多路徑 Ensemble OCR**（original / enhance2x / bw / gray 四種預處理，高分候選提早中斷；依「台灣規則評分 × OCR 信心度 × 編輯距離 × 使用者車種偏好」選最優解）
  - ✅ **UI 呈現「格式名稱標籤」**（如「汽車·新型 ‧ original」），辨識/手動結果皆附註格式名稱與命中管線
  - ✅ OCR 逾時防掛點（15 秒 timeout）+ 模組預熱（首次點擊零延遲）
  - ✅ 顯著錯誤大面板提示 + 結果卡自動捲動至畫面中央 + 擷圖三重試
  - ✅ 自動辨識模式：每 3 秒自動擷取與辨識一次，適用警衛廳常駐掃描
  - ✅ 手動登錄與修正：辨識結果可手動修正車牌、切換車種；另提供獨立手動登錄列
  - ✅ 辨識歷史：本機快取最多 50 筆紀錄（含車牌、類型、信心度、擷圖、建立時間、格式名稱），可逐筆刪除或清空
  - ✅ 行動相容性：`iframe allow` + `playsinline` + `facingMode` 針對 iOS/Android 與 LINE 內嵌瀏覽器優化

---

### 📝 8. 抄錶紀錄（未完成）
> 住戶端可以輸入每期電錶、水錶、瓦斯錶等數值，後台可收集資料自動計算繳費金額。
- **頁面**：未建立（建議 `meter-reading.html`，住戶 + 後台共用）
- **未來產品規格（待開發）**：
  - 📌 後台設定：
    1. 抄錶項目：自訂要抄什麼（電錶 尖峰/離峰、水錶、瓦斯錶、第四台、管理費 等）
    2. 費率公式：每度單價、基本費、超過度數累進費率、瓦斯立方米費率
    3. 抄錶週期設定：每月 1 號 / 每雙月 / 每季（自動通知住戶上傳）
  - 📌 住戶端抄錶：
    1. 每期收到抄錶通知推播
    2. 點擊輸入頁 → 上傳「錶頭照片」（避免填錯）+ 手動輸入數字（系統自動比對上期數字是否合理）
    3. 送出後 → 後台或總幹事可抽驗照片
  - 📌 後台計費：
    1. 自動帶入上期 → 本期數字 → 計算本期應繳金額（含基本費 / 累進）
    2. 自動產生繳費通知單 PDF，住戶可在前台下載
    3. 未繳納自動納入「#9 收支報表 未繳管理費催收清單」
  - 📌 歷史查詢：住戶可看過去 2 年抄錶與繳費紀錄曲線圖

---

### 📝 9. 收支報表（未完成）
> 記錄社區各項收入支出記帳功能，可產生日報表 / 月報表 / 年報表，衍生未繳管理費催收通知。
- **頁面**：未建立（建議 `finance-ledger.html`，後台專用；住戶端看自己繳費紀錄整合在 member.html）
- **未來產品規格（待開發）**：
  - 📌 記帳系統（後台）：
    1. 收入/支出 流水帳：分類（管理費收入、停車收入、設施收入、修繕支出、薪資、水電瓦斯、其他）、金額、日期、對象、附件（收據/發票/轉帳證明）
    2. 會計科目自訂：管委會可依社區需求自行新增科目
  - 📌 自動報表產出：
    1. 📄 日報表：當日收支明細 + 結餘
    2. 📄 月報表：本月各科目收支統計長條圖 + 對比上月
    3. 📄 年報表：全年收支 + 各項比例圓餅圖、結餘 vs 預算
    4. 自動發布到「#5 公告系統 財務報表」區給住戶查看
  - 📌 管理費與催收：
    1. 每期（月/季）自動產生每戶應繳管理費 + 各項分攤費（從 #8 抄錶數字帶入）
    2. 繳費通知：推播 + Email + 紙本 PDF
    3. **催收通知**：逾期 7 天 → 第一次催收；逾期 30 天 → 第二次催收（含滯納金%）；逾期 90 天 → 自動列入管委會催收名單
    4. 住戶端：我的未繳清單 → 線上繳費（未來串金流）或顯示繳費帳號

---

### 📝 10. 報到投票（未完成）
> 區分所有權人會議、或其他會議的出席報到統計、以及會議中各項議題投票資訊。
- **頁面**：未建立（建議 `meeting-vote.html`，後台建立 + 住戶端參與）
- **未來產品規格（待開發）**：
  - 📌 後台建立會議：
    1. 會議基本資料：名稱（區分所有權人會議/管委會會議/住戶座談）、日期時間、地點、主席、出席對象（全社區 / 特定棟）
    2. 議程設定：每個議題名稱、說明、附件 PDF（會議手冊）
    3. **投票議題設定**：投票類型（表決 / 選舉 / 民意調查）、選項（同意/反對/棄權 或多人候選）、是否記名投票、投票時間
  - 📌 報到（實體 + 線上混合）：
    1. 現場報到：住戶掃描自己專屬 QR Code (S2) 快速報到 / 保全掃描
    2. 線上報到：線上參與的住戶在會議開始時按「我要報到」
    3. 出席率即時看板：應到 / 已到 / 法定出席門檻（例如 1/2 以上才可開議）顯示是否達標
  - 📌 投票功能：
    1. 住戶投票（可設定每戶 1 票 / 按持分比例）
    2. 即時開票：投票截止 → 自動計票 + 長條圖結果
    3. 投票結果 PDF 留存，同步到「#5 公告系統 會議紀錄」頁

---

### 📝 11. 交辦事項（未完成）
> 管委會、住戶交辦事項紀錄、追蹤，避免事情交代下去卻石沉大海。
- **頁面**：未建立（建議 `task-tracker.html`，後台 + 住戶都可進入）
- **未來產品規格（待開發）**：
  - 📌 案件建立：
    1. 建立來源：住戶端提報 / 管委會交辦 / 總幹事自排
    2. 事項類型：修繕類、行政事務、活動籌備、法令事項、其他
    3. 指派負責人、設定優先度（高/中/低）、**預計完成日期**、敘述 + 照片附件
  - 📌 進度追蹤：
    1. 看板（To Do / Doing / Done）拖拉更新進度
    2. 每次進度更新要填寫說明 + 照片（例：修繕完成照片）
    3. 逾期未完成自動紅色標註 + 通知負責人 + 管委會
  - 📌 閉環驗收：
    1. 負責人回報「完成」→ 提案人或管委會需做「驗收確認」
    2. 不通過退回重做，通過才關閉案件
  - 📌 歷史查詢：所有歷史交辦、完成率、各負責人統計

---

### 📝 12. 勤務管理（未完成）
> 顯示社區總幹事、秘書、清潔、機電、保全人員的出勤狀況。
- **頁面**：未建立（建議 `attendance.html`，後台管理 + 人員 APP 打卡）
- **未來產品規格（待開發）**：
  - 📌 人員編制：後台建立所有勤務人員（總幹事/秘書/清潔員/機電工程師/保全人員）、職稱、負責區域、班表（早班/晚班/輪休）
  - 📌 打卡出勤：
    1. **GPS 打卡**（工作地點半徑 500 公尺內才能打卡，避免在家打卡）
    2. **QR Code 打卡**（警衛台或清潔定點有 QR，掃描才代表有到現場）
    3. 請假 / 補打卡申請 → 管委會核准
  - 📌 勤務狀態看板（管委會 + 住戶可看部分資訊）：
    1. 今日誰值班、現在在不在社區（綠色在線 / 灰色請假 / 紅色缺勤）
    2. 保全夜間巡邏點位回報：巡邏 QR 點 → 掃描時間存軌跡
    3. 清潔人員完成的區域（回報照片）
  - 📌 薪資出勤報表：月底自動計算出勤天數、加班時數、請假天數 → 提供給會計計薪

---

### 🚧 13. 關懷救援（部分完成）
> 高風險住戶（獨居長者、單親、身心障礙）的關懷與救援機制。**包含 SOS 呼叫（已完成）、72 小時關懷（部分完成）、各項提醒功能（未完成）**
- **頁面**：救援整合頁建議 `sos-care.html`；**SOS 已整合在住戶頁浮動按鈕**
- **進度說明**：
  - ✅ **手機 SOS 呼叫（已完成）**：住戶頁右下角紅色 SOS 浮動按鈕 → 一鍵按下後：自動傳送住戶位置、戶號、緊急聯絡人，通知管理中心 + 預設聯絡人（可設定 LINE/簡訊/Email）
  - 🚧 **72 小時關懷（部分完成）**：後台可標記「高關懷住戶名單」→ 若連續 72 小時住戶沒有任何 APP 登入或任何活動紀錄 → 自動提醒總幹事致電關懷，部分邏輯已有但需整合完善
  - 📝 **各項提醒功能（未完成，規格如下）**：
    1. 醫療提醒：後台或家屬設定「高血壓吃藥時間 / 回診日期」→ 準時推播 + 住戶端彈窗提醒
    2. 生日/節慶問候：系統自動在住戶生日 / 重要節日推播祝福 + 總幹事簽名
    3. 關懷探訪排程：後台建立每月探訪計畫 → 完成後登記探訪紀錄（照片 + 家屬回饋）

---

### 📝 14. 生活服務（未完成）
> 建置社區周遭店家資訊，包含「食、衣、住、行、育、樂、政府、修繕」等項目，讓住戶不用 google 找。
- **頁面**：未建立（建議 `life-service.html`，住戶端 + 後台店家管理）
- **未來產品規格（待開發）**：
  - 📌 8 大分類（可自訂）：
    1. 🍜 **食**：便當店、餐廳、超商、早餐店、市場
    2. 👕 **衣**：洗衣店、裁縫店
    3. 🏠 **住**：水電行、搬家、室內設計、房屋仲介
    4. 🚗 **行**：計程車隊、機車行、汽車保養廠、Ubike 站
    5. 📚 **育**：國小/國中/補習班、安親班、才藝班、圖書館
    6. 🎮 **樂**：公園、運動中心、電影院、KTV
    7. 🏢 **政府**：區公所、戶政事務所、健保服務點、郵局、警察局/消防隊
    8. 🔧 **修繕**：水電師傅、冷氣維修、木工、油漆、鎖匠
  - 📌 店家資訊：名稱、地址、電話（一鍵撥打）、Google 地圖連結（一鍵導航）、營業時間、公休日、簡介、照片、社區專屬優惠（QAi 獨家合作折扣）
  - 📌 後台管理 + 住戶回饋：
    1. 總幹事新增 / 下架店家、認證「社區推薦」標章
    2. 住戶評分 + 評論、檢舉不實店家
  - 📌 推播：新店家加入 / 限定優惠 可推播給社區住戶

---

### 🏁 15. 區大直播（已完成）
> 可即時觀看區大現場直播，也可以觀看其他歷史區大影片（社區活動、管委會開會、重要發布）。
- **頁面**：`live-meeting.html?v=30`
- **對應 JS**：`js/live-meeting.js?v=24`
- **後台 admin.html 管理功能**：
  - ✅ **直播連結設定**：貼上 YouTube 直播網址 → 住戶端直播 tab 可看
  - ✅ **歷史影片 CRUD**：標題、活動日期、YouTube 網址 → 自動抓 YouTube 當封面
  - ✅ 卡片編輯 / 刪除：刪除有「雙重確認機制」（第一次確認要刪除？第二次再次顯示標題名確認永久刪除）
  - ✅ 儲存 Timestamp 未定義、清單不出現等歷史 bug 已修復
- **住戶端雙分頁（精簡版，移除我的紀錄 tab）**：
  - ✅ **直播 tab**：main 區只顯示後台設定的 YouTube 直播嵌入播放器
  - ✅ **歷史影片 tab**：main 區完全隱藏直播畫面，只顯示「水平卡片列表」（與後台形式一致）
    - 卡片高度優化：封面 `aspect-ratio: 16/5`（高度縮小 17%）、字型/padding 皆縮小
    - 右側「另開 YouTube」按鈕已移除，更簡潔
    - **雙模式點擊分流**：
      - 📌 點擊卡片空白 / 標題 / 日期 / 背景 → **另開新分頁到 YouTube 原網站**
      - 📌 點擊封面中央播放 SVG ▶ → **頁面內 Lightbox 黑幕直接播放**（16:9 iframe、自動靜音播放、右上 × 按鈕 / 點背景 / ESC 三種方式關閉；關閉時自動清空 iframe 停止發出聲音）
- **Firestore 權限**：規則檔統一為 `firebase/firebase.rules`（`firebase.json` 指向此檔），住戶端可讀取歷史影片清單（已解決 Permission Denied 問題）

---

### 📝 16. 電子看板（未完成）
> 可連線其他 QAi 登錄系統裝置（電子看板硬體，例如：警衛台電視牆、電梯顯示器、社區大門螢幕），設定電子看板內容。
- **頁面**：未建立（建議 `digital-signage.html` 後台專用；看板本身顯示頁 `signage-display.html`）
- **未來產品規格（待開發）**：
  - 📌 後台建立裝置：
    1. 裝置 QR Code 成對：每台電子看板裝置出廠有 QR → 掃描即可綁定至社區
    2. 裝置類型：警衛台大電視 / 電梯螢幕 / 社區大門 LED / 活動中心廣告牆
  - 📌 內容管理（排程 + 輪播）：
    1. 內容類型：圖片輪播、影片（YouTube/MP4）、**#5 公告系統**最新滾動跑馬燈、**天氣 + 空氣品質**、**停車位剩餘數**、訪客登記狀況
    2. 排程：週一至週五 08-09 播放通勤資訊；下午播放公告；晚間播放活動資訊
    3. 緊急插播：颱風警報 / 停水停電通知 → 一鍵插播所有看板 100% 顯示
  - 📌 看板遠端控管：
    1. 線上狀態監控（綠色上線 / 紅色斷線）
    2. 遠端重開機、調整亮度、更新快取、清除內容

---

### 🏁 17. 清潔通報（已完成）
> 住戶可即時通報清潔人員處理清潔，加速環境問題回應。
- **頁面**：`bulletin-clean.html?v=9`（整合住戶通報 + 後台查核 + 排程）
- **對應 JS**：`js/bulletin-clean.js?v=2`
- **住戶端通報**：
  - ✅ 一鍵通報：選擇地點（A 棟 3F 樓梯間 / B 棟電梯 / 公園 …）+ 問題描述（垃圾滿、髒亂、異味…）+ **上傳現場照片最多 3 張**
  - ✅ 進度追蹤：未處理 / 處理中 / 已完成（可看處理前後對比圖）
- **後台管理**：
  - ✅ 排程設定：每週清潔時間表（星期一三五清 A 棟、二四六清 B 棟…）、負責清潔員
  - ✅ 通報案件處理：接獲住戶通報 → 自動推播給負責清潔員 → 完成後上傳處理後照片 + 完成時間 → 通知通報住戶驗收
  - ✅ 查核點檢：總幹事可定期抽查清潔完成度，評分 / 備註
- **清潔歷史**：所有通報 / 排程 歷史留存，依日期區間篩選

---

### 🏁 18. 社區活動（已完成）
> 放置社區活動影片、圖片，讓沒到場的住戶也能參與活動回顧。
- **頁面**：`bulletin-activity.html?v=8`（同時有活動報名 + 活動紀錄）
- **對應 JS**：`js/bulletin-activity.js?v=2`
- **後台建立活動**：
  - ✅ 欄位：活動名稱、日期時間、地點、**活動封面圖**、主辦單位、費用、**報名人數上限**、報名截止日、對象（全住戶 / 親子 / 長者）
  - ✅ **活動影片 / 圖片上傳區**：活動結束後可上傳活動照片數十張 + YouTube 活動紀錄影片連結
- **住戶端功能**：
  - ✅ 活動圖卡瀏覽：最新活動 / 歷史活動分頁
  - ✅ **線上報名系統**（還沒到活動前）：選擇參加人數（大人幾位 / 小孩幾位）→ 自動計費 → 報名成功通知 → 我的報名頁面
  - ✅ **活動紀錄區**（活動結束後）：照片輪播牆 + 活動 YouTube 影片直接嵌入觀看 + 住戶留言 / 按讚
  - ✅ 候補機制：名額額滿 → 自動進入候補，有人取消時自動遞補通知

---

## 🌟 特殊功能（3 項皆 🏁 已完成）

---

### 🏁 S1. 對講機
> 各住戶可以聯繫管理中心，管理中心可聯繫各住戶（取代傳統室內對講機，手機就可打）。
- **頁面**：`chatphone.html` + 通話紀錄 `callrecord.html`
- **功能內容**：
  - ✅ **WebRTC 語音對講**（P2P 或中繼）：雙向語音通話、品質穩定
  - ✅ 聯絡人分類：我的住戶、社區後台（總幹事/秘書）、警衛台、常用廠商
  - ✅ 通話中功能：靜音、擴音、保留、小視窗
  - ✅ 自動存通話紀錄：通話完自動寫入 `callrecord.html`，欄位包含：來電者/號碼、受話方、時間、通話時長、結果（接通/未接），分頁查看未接來電（紅 badge 提醒）、已接、已撥
  - ✅ 後台設定：分機號碼分配、撥打權限、錄音開關（若開啟錄音存檔可事後調閱）
- **整合場景**：訪客來警衛台 → 警衛台透過對講機打給住戶確認 → 准許進入

---

### 🏁 S2. 住戶專屬 QR Code 碼
> 每位住戶有獨一無二的 QR Code 圖片，可應用在各項 QAi生活網功能中使用。
- **顯示位置**：`member.html` 住戶前台「我的 QR Code」區塊、側邊選單常駐入口
- **功能內容**：
  - ✅ 每位住戶產生**專屬且不可逆編碼** QR Code（含住戶 ID + 簽章，防止偽造）
  - ✅ 可下載儲存到手機照片或列印貼在門後
- **已整合的使用場景**（持續增加中）：
  1. 📦 **#1 包裹郵件**：領包裹時，保全掃描住戶 QR → 快速帶出戶號、直接簽收免輸入
  2. 👤 **#2 訪客紀錄**：訪客邀請 QR（同樣機制）；住戶本人報到
  3. 🏋️ **#4 設施預約**：現場掃描 QR 快速簽到進場
  4. 🗳️ **#10 報到投票（未來）**：會議現場掃描 QR 快速報到 + 投票身分驗證
  5. 🕒 **#12 勤務（未來）**：巡邏點位 QR、清潔回報 QR

---

### 🏁 S3. 住戶點數
> 可自定義點數發放規則，可應用在各項 QAi生活網功能中使用（鼓勵住戶參與社區事務）。
- **後台設定頁**：`admin.html` 住戶點數管理模組
- **功能內容**：
  - ✅ **自訂發放規則（後台設定）**：
    1. 行為類型：登入打卡（每日 1 點）、參加社區活動（+10 點）、通報環境清潔有效（+5 點）、參加管委會投票（+15 點）、共享停車位（依時數 +點）
    2. 點數發放對象 / 上限規則：每日上限、每個行為是否可重複
  - ✅ **點數消費 / 兌換規則（後台設定）**：
    1. 預約設施扣點（例 KTV 一小時扣 5 點）、活動報名優先序（高點數優先）
    2. 未來可擴充：社區商店折抵、廠商優惠券、管理費折抵
  - ✅ **住戶端顯示**：首頁顯示目前持有總點數、「點數明細」頁（+點 / -點 全部歷史，可看原因）
- **整合場景**：
  - #7 綠色停車（共享車位賺點）、#4 設施預約（扣點）、#18 社區活動（參加加點）

---

## 🛡️ Footer 廣告模組（所有住戶頁 12 頁共用）
所有住戶頁下方皆有 **Footer 輪播廣告列**，已完成「零裁邊」雙層機制，可上架活動公告、廠商合作廣告。
- **套用 12 頁**：member / parcel / parking / facility / visitor-resident / live-meeting / bulletin-community / bulletin-finance / bulletin-meeting / bulletin-repair / bulletin-clean / bulletin-activity
- **檔案**：`css/ads-footer.css?v=13`、`js/ads-footer.js?v=14`
- **特色**：
  - ✅ **不依長寬比例自動變形、上下左右完全零裁邊**（4 層級 `overflow: visible` + `object-fit: fill` 全前綴 + `requestAnimationFrame` 像素級強制對齊 track 容器）
  - ✅ `max-height: 96px` / `min-height: 40px`：高度彈性、不佔用主畫面空間
  - ✅ 自動輪播（淡入淡出動畫）、可設定啟用/停用、點擊可導向外部連結
  - ✅ 多重重新對齊保證：`ResizeObserver` 三層元素 + `resize` debounce 50ms + `img.onload / onerror` + setTimeout 0/120/400ms 三次再對齊，解決舊 Safari / Android WebView object-fit 失效問題

---

## 🧩 共用基礎建設

| 項目 | 檔案路徑 / 版本 | 用途說明 |
|---|---|---|
| **Service Worker（PWA 快取核心）** | `sw.js`（`CACHE_VERSION = nwapp-v859`） | 離線可用、所有靜態資源版本控管、PWA 安裝到手機桌面 |
| **PWA 安裝引導** | `js/pwa.js?v=16` + `css/pwa.css` | 彈窗引導使用者「加到主畫面」安裝 QAi生活網到手機桌面像 App 一樣 |
| **Firebase 設定 + 權限 Rules** | `js/firebase-config.js`<br>`firebase/firebase.rules` | Auth 登入驗證 / Firestore 資料庫初始化；**權限規則只維護這一份**（`firebase.json` 的 `firestore.rules` 指向此檔），勿再另存副本以免不同步 |
| **PDF 檢視器** | `pdf-viewer.html` + `js/pdf-viewer.js` + `js/pdf-viewer-launcher.js?v=3` | 所有公告附件 PDF（財報/會議手冊/合約）線上直接檢視，不需強制下載 |
| **全站 CSS 主題** | `css/system.css?v=6`、`css/admin.css?v=5`、`css/member.css`、`css/index.css` | 主色 `#d32f2f`（深紅）、卡片/按鈕/表單共用樣式、響應式（手機/平板/桌機）|
| **PWA 設定檔** | `manifest.webmanifest` | App 名稱（QAi生活網）、主題色、Icon（192px/512px SVG）、手機安裝用 |

---

## 🚀 版本升級 & 部署 SOP（鐵則）
> ⚠️ **每次修改 JS / HTML / CSS 檔案後，以下 3 項必須完全同步升級，否則使用者手機會吃到 PWA 舊快取，導致改了卻看不到變化！**

### Step 1：升級 `sw.js` 三大項目
- ✅ ① **`CACHE_VERSION` 全域版號**（例 nwapp-v288 → nwapp-v289，+1 即可）
- ✅ ② **`PRECACHE` 陣列內所有修改過檔案的 `?v=` 版本參數**（例：`live-meeting.html?v=29` → `v=30`）
- ✅ ③ **所有 HTML 頁面中的 `<link>` 與 `<script>` 引用的 `?v=` 版本參數**（例：`live-meeting.html` 內 `<script src="js/live-meeting.js?v=23">` → `v=24`）

### Step 2：如果有修改 Firestore 權限規則
- ✅ ① 修改權限規則檔（**只有這一份**，`firebase.json` 已指向它）：
  - `c:\Users\...\nwapp\nw-app-v2\firebase\firebase.rules`
- ✅ ② 執行部署指令（PowerShell 5）：
  ```powershell
  firebase.cmd deploy --only firestore:rules
  ```

### Step 3：PWA 快取驗證（必做）
1. 打開 Chrome DevTools → Application → Storage
2. 點選 **「Clear site data」** 全部清除
3. 按 `Ctrl + Shift + R` 強制重新整理（跳過快取）
4. 確認畫面有你的修改 → 確認 `Application → Service Workers` 顯示最新版號

---

## 🎯 每次改版後驗證 SOP
1. **基本導航**：3 種角色（系統管理員 / 社區後台 / 住戶）登入，確認都能進到正確入口頁，tab 切換不會卡死或空白
2. **Firestore onSnapshot 即時同步（雙向驗證）**：
   - 後台 `admin.html` 新增「歷史影片 / 公告 / 包裹 / 活動」任一 → 住戶端 30 秒內卡片要自動出現（不必重整）
   - 住戶端發送「清潔通報 / 訪客邀請 / 設施預約」任一 → 後台 30 秒內要自動出現
3. **#15 區大直播 兩種播放模式**：
   - 點卡片空白 → 另開 YouTube 新分頁 ✔
   - 點中央播放按鈕 → Lightbox 黑幕播放、關閉後停止發聲 ✔
4. **🛡️ Footer 廣告零裁邊（4 種極端比例測試）**：
   - 長直圖 1:3（例 300×900）/ 超寬圖 3:1（900×300）/ 正方形 1:1 / 不規則 5:2
   - 以上 4 種比例 → 上下左右 4 邊皆完整顯示、完全無裁切 ✔
   - 手機旋轉（直向↔橫向）自動重新對齊 ✔
5. **特殊功能整合測試**：
   - S2 住戶 QR Code：掃描後 → 包裹快速簽收（不需輸入戶號）✔
   - S3 住戶點數：登入打卡、預約設施 → 明細頁會顯加點/扣點 ✔
   - S1 對講機：通話 → 掛斷 → `callrecord.html` 有紀錄 ✔
