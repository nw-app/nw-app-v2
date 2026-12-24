/*!
 * parking-v2-view.js — 車牌辨識系統（可內嵌元件）
 * 內容：車道車牌辨識（相機預覽、OCR 辨識、白名單比對、進出事件紀錄、進場／離場柵門）。
 * 由 parking-v2.html 的畫面與程式移植而成，供：
 *   1) admin.html「車道辨識」模組以非 iframe 方式內嵌（mount(host, { embedded: true })）
 *   2) parking-v2.html 獨立頁（mount(host, { embedded: false })）
 * 對外介面：window.NwParkingV2View.mount(hostEl, opts) -> { switchTab, reloadVehicles, destroy }
 *   opts = { embedded, onTabChange }
 * 註：本檔由 parking-v2.html 移植；修改畫面或邏輯時請以本檔為準（parking-v2.html 僅為外殼）。
 */
(function () {
  "use strict";

  // ==== 樣式（來自 parking-v2.html <style> 與內嵌補充） ====
  var STYLE = `.nv-root {
            font-family: 'Inter', 'Microsoft JhengHei', sans-serif;
        }
        @keyframes scan {
            0% { transform: translateY(0); }
            50% { transform: translateY(calc(100vh - 220px)); }
            100% { transform: translateY(0); }
        }
        .animate-scan {
            animation: scan 2.2s ease-in-out infinite;
        }

/* ==== 內嵌用基本樣式（模擬 Tailwind Preflight，僅作用於本元件，避免影響後台其他區塊）==== */
:where(.nv-root, .nv-root *) { box-sizing: border-box; border-width: 0; border-style: solid; border-color: #e5e7eb; }
:where(.nv-root) { font-family: 'Inter', 'Microsoft JhengHei', sans-serif; line-height: 1.5; }
:where(.nv-root) h1, :where(.nv-root) h2, :where(.nv-root) h3, :where(.nv-root) h4, :where(.nv-root) p { margin: 0; }
:where(.nv-root) h1 { font-size: inherit; font-weight: inherit; }
:where(.nv-root) ul, :where(.nv-root) ol { margin: 0; padding: 0; list-style: none; }
:where(.nv-root) button, :where(.nv-root) input, :where(.nv-root) select, :where(.nv-root) textarea { font: inherit; color: inherit; margin: 0; }
:where(.nv-root) button { background-color: transparent; background-image: none; cursor: pointer; text-transform: none; }
:where(.nv-root) img, :where(.nv-root) video { max-width: 100%; height: auto; }
:where(.nv-root) img, :where(.nv-root) video, :where(.nv-root) canvas, :where(.nv-root) svg { display: block; vertical-align: middle; }

/* ==== 元件外框：填滿容器（後台內嵌時由 .lane-recognize-main-lock 決定高度）==== */
.nv-root {
  display: flex;
  flex-direction: column;
  background: #020617;
  color: #f1f5f9;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.nv-root.nv-embedded #appTabbar { display: none !important; }
.layout.lane-recognize-main-lock #laneRecognizeHost .nv-root {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}
html.nv-standalone, html.nv-standalone body { height: 100%; margin: 0; background: #020617; }
html.nv-standalone #laneRecognizeHost { height: 100%; display: flex; }
`;

  // ==== 標記（來自 parking-v2.html <body>） ====
  var MARKUP = `

    <!-- 頂部導覽列 -->
    <header class="border-b border-slate-800 bg-slate-900/90 backdrop-blur-md shrink-0 z-50">
        <div class="w-full px-5 h-14 flex items-center justify-between">
            <div class="flex items-center space-x-3">
                <div class="bg-cyan-500/20 p-1.5 rounded-lg border border-cyan-500/30">
                    <i data-lucide="scan-line" class="w-5 h-5 text-cyan-400"></i>
                </div>
                <div>
                    <h1 class="text-lg font-bold tracking-wide text-white leading-tight">智慧車牌辨識系統</h1>
                    <p class="text-[11px] text-slate-400">ALPR Engine v2.1 • 全自動即時監控模式</p>
                </div>
            </div>
            <div class="flex items-center space-x-3">
                <span id="thresholdBadge" class="text-xs px-2.5 py-1 rounded-full bg-slate-800 text-cyan-300 border border-slate-700 font-mono">
                    閥值: 120
                </span>
                <span id="autoScanBadge" class="flex items-center text-xs px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    <span class="w-2 h-2 rounded-full bg-emerald-400 mr-2 animate-ping"></span>
                    自動辨識運行中
                </span>
                <span id="aiStatusBadge" class="hidden items-center text-xs px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                    <span class="w-2 h-2 rounded-full bg-cyan-400 mr-2"></span>
                    AI 辨識待測
                </span>
                <span id="engineStatus" class="flex items-center text-xs px-3 py-1 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20">
                    <span class="w-2 h-2 rounded-full bg-amber-400 mr-2 animate-pulse"></span>
                    辨識引擎載入中...
                </span>
            </div>
        </div>
    </header>

    <!-- 主要內容區：分頁容器（首頁／白名單），由頁尾分頁按鈕列切換 -->
    <div class="flex-1 min-h-0 overflow-hidden">
    <div id="viewHome" class="w-full h-full px-4 py-3 grid grid-cols-12 gap-4 min-h-0 overflow-hidden">
        
        <!-- 左側：影像輸入與辨識畫布 (佔 8 欄) -->
        <section class="col-span-12 lg:col-span-8 flex flex-col space-y-3 min-h-0">
            <!-- 控制面板 -->
            <div class="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div class="flex items-center space-x-2">
                    <button id="btnCameraMode" onclick="__NV.openSourcePicker()" class="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-cyan-600/20 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-600/30 transition-all">
                        <i data-lucide="video" class="w-3.5 h-3.5"></i>
                        <span>選擇來源</span>
                    </button>
                    <button onclick="__NV.startCamera()" class="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-800 border border-slate-700 transition-all">
                        <i data-lucide="camera" class="w-3.5 h-3.5"></i>
                        <span>本機預設鏡頭</span>
                    </button>
                    <button onclick="document.getElementById('imageInput').click()" class="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-800 border border-slate-700 transition-all">
                        <i data-lucide="image" class="w-3.5 h-3.5"></i>
                        <span>改用圖片測試</span>
                    </button>
                </div>

                <div class="flex items-center space-x-2">
                    <button id="btnToggleAuto" onclick="__NV.toggleAutoScan()" class="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600/20 text-amber-300 border border-amber-500/30 hover:bg-amber-600/30 transition-all">
                        <i data-lucide="pause" class="w-3.5 h-3.5"></i>
                        <span>暫停自動</span>
                    </button>
                    <button id="btnAnalyze" onclick="__NV.processCurrentFrame(false)" class="flex items-center space-x-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-all shadow-lg shadow-emerald-900/20">
                        <i data-lucide="cpu" class="w-3.5 h-3.5"></i>
                        <span>立即辨識</span>
                    </button>
                </div>
            </div>

            <!-- 視覺化畫布容器 -->
            <div id="stage" class="relative bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex-1 min-h-0 flex items-center justify-center">
                <!-- 隱藏的檔案輸入 -->
                <input type="file" id="imageInput" accept="image/*" class="hidden" onchange="__NV.handleImageUpload(event)">

                <!-- 攝影機即時影像 -->
                <video id="videoFeed" autoplay playsinline muted class="w-full h-full object-contain"></video>

                <!-- 處理與圖片顯示用的 Canvas -->
                <canvas id="displayCanvas" class="hidden relative z-10 max-w-full max-h-full object-contain"></canvas>

                <!-- 車牌自動框選覆蓋層（綠色搜尋框，pointer-events none，不影響辨識） -->
                <canvas id="plateOverlay" class="hidden absolute pointer-events-none z-10"></canvas>

                <!-- 影像來源選擇面板（本機攝影機 / 車道辨識的 RTSP 攝影機 / 圖片） -->
                <div id="cameraFallback" class="hidden absolute inset-0 flex flex-col items-center justify-center bg-slate-950/95 backdrop-blur-sm p-4 overflow-y-auto z-20">
                    <div class="w-full max-w-lg">
                        <div class="flex items-center space-x-2 mb-3">
                            <i data-lucide="cctv" class="w-5 h-5 text-cyan-400"></i>
                            <h3 class="text-sm font-semibold text-white">選擇影像來源</h3>
                        </div>

                        <!-- 本機攝影機 -->
                        <div class="mb-3 bg-slate-900 border border-slate-800 rounded-xl p-3">
                            <div class="text-xs text-slate-300 font-medium mb-2 flex items-center">
                                <i data-lucide="video" class="w-3.5 h-3.5 mr-1.5 text-cyan-400"></i>本機攝影機
                            </div>
                            <div class="flex gap-2">
                                <select id="localCamSelect" class="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-200"></select>
                                <button onclick="__NV.useSelectedLocalCamera()" class="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium transition-colors">使用</button>
                            </div>
                            <p class="text-[10px] text-slate-500 mt-1.5">需先允許瀏覽器攝影機權限，才會顯示裝置名稱。</p>
                        </div>

                        <!-- 車道辨識的 RTSP 攝影機 -->
                        <div class="mb-3 bg-slate-900 border border-slate-800 rounded-xl p-3">
                            <div class="text-xs text-slate-300 font-medium mb-2 flex items-center">
                                <i data-lucide="radio-tower" class="w-3.5 h-3.5 mr-1.5 text-cyan-400"></i>車道辨識的 RTSP 攝影機
                            </div>
                            <div class="flex gap-2">
                                <select id="rtspCamSelect" class="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-200"></select>
                                <select id="camDirectionSelect" onchange="__NV.onCamDirectionChange(this.value)" title="設定此攝影機為進場或離場攝影機"
                                    class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-200">
                                    <option value="in">進場</option>
                                    <option value="out">離場</option>
                                </select>
                                <button onclick="__NV.useSelectedRtspCamera()" class="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium transition-colors">使用</button>
                            </div>
                            <p id="rtspHint" class="text-[10px] text-slate-500 mt-1.5">讀取「車道辨識 → 車道設定」新增的攝影機（本機快取）。瀏覽器無法直讀 RTSP，將透過 go2rtc 的 HLS／快照播放。</p>
                        </div>

                        <!-- 在地 AI 車牌辨識服務（自架、不上雲；選填） -->
                        <div class="mb-3 bg-slate-900 border border-slate-800 rounded-xl p-3">
                            <div class="text-xs text-slate-300 font-medium mb-2 flex items-center">
                                <i data-lucide="cpu" class="w-3.5 h-3.5 mr-1.5 text-cyan-400"></i>在地 AI 車牌辨識（選填，高辨識引擎）
                            </div>
                            <div class="flex gap-2">
                                <input id="lprSvcUrl" type="text" autocomplete="off" placeholder="http://127.0.0.1:8099"
                                    class="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500">
                                <button onclick="__NV.testLprService()" class="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium transition-colors">測試連線</button>
                            </div>
                            <p id="lprSvcHint" class="text-[10px] text-slate-500 mt-1.5">留空＝使用瀏覽器內建 OCR。填入後優先交由在地 AI 服務（fast-plate-ocr 車牌專用模型，字元順序更準）；服務未啟動或逾時時自動回退 Tesseract。安裝：於 tools\\lpr-service 雙擊 start-lpr.bat。</p>
                        </div>

                        <!-- 上傳圖片 -->
                        <div class="mb-3 bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center justify-between">
                            <div class="text-xs text-slate-300 font-medium flex items-center">
                                <i data-lucide="image" class="w-3.5 h-3.5 mr-1.5 text-cyan-400"></i>改用圖片測試
                            </div>
                            <button onclick="document.getElementById('imageInput').click()" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors">選擇圖片</button>
                        </div>

                        <button onclick="__NV.closeSourcePicker()" class="w-full px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors">關閉</button>
                    </div>
                </div>

                <!-- 辨識中的掃描線動畫 -->
                <div id="scanOverlay" class="hidden absolute inset-0 pointer-events-none overflow-hidden">
                    <div class="w-full h-0.5 bg-cyan-400 shadow-[0_0_16px_#22d3ee] animate-scan"></div>
                    <div class="absolute top-3 left-3 bg-slate-950/85 border border-cyan-500/40 px-3 py-1.5 rounded-lg flex items-center space-x-2 shadow-xl">
                        <i data-lucide="loader-2" class="w-3.5 h-3.5 text-cyan-400 animate-spin"></i>
                        <span id="progressText" class="text-xs font-medium text-cyan-100">辨識中...</span>
                    </div>
                </div>

                <!-- 縮放控制：手動拉近／拉遠（預覽同步） -->
                <div id="zoomControls" class="hidden absolute bottom-3 right-3 z-30 flex items-center gap-2 bg-slate-950/80 border border-slate-700 rounded-lg px-2.5 py-1.5 backdrop-blur">
                    <button onclick="__NV.nudgeZoom(-0.25)" title="拉遠" class="p-1 rounded text-slate-300 hover:text-white hover:bg-slate-700 transition-colors">
                        <i data-lucide="zoom-out" class="w-4 h-4"></i>
                    </button>
                    <input id="zoomRange" type="range" min="1" max="4" step="0.1" value="1" oninput="__NV.onZoomChange(this.value)" class="w-28 h-1 accent-cyan-500 cursor-pointer">
                    <button onclick="__NV.nudgeZoom(0.25)" title="拉近" class="p-1 rounded text-slate-300 hover:text-white hover:bg-slate-700 transition-colors">
                        <i data-lucide="zoom-in" class="w-4 h-4"></i>
                    </button>
                    <span id="zoomValue" class="text-[11px] font-mono text-cyan-300 w-9 text-center">1.0x</span>
                    <button onclick="__NV.resetZoom()" title="重置縮放" class="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-700 transition-colors">
                        <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i>
                    </button>
                </div>
            </div>

            <!-- 當前辨識結果即時展示卡 -->
            <div class="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-4 shrink-0">
                <div class="flex items-center space-x-4">
                    <div class="bg-slate-950 border-2 border-slate-700 rounded-lg px-5 py-2 min-w-[180px] text-center shadow-inner">
                        <div class="text-[9px] text-slate-500 tracking-widest uppercase">TAIWAN • 臺灣</div>
                        <div id="currentPlateDisplay" class="text-2xl font-mono font-bold tracking-widest text-white">
                            --- ----
                        </div>
                    </div>
                    <div>
                        <div class="text-[11px] text-slate-400 mb-1">辨識信心度</div>
                        <div class="flex items-center space-x-2">
                            <div class="w-28 h-2 bg-slate-800 rounded-full overflow-hidden">
                                <div id="confidenceBar" class="h-full bg-emerald-500 transition-all duration-500" style="width: 0%"></div>
                            </div>
                            <span id="confidenceText" class="text-sm font-semibold text-emerald-400">0%</span>
                        </div>
                        <div id="rawOcrOutput" class="text-[10px] text-slate-500 mt-1 font-mono truncate max-w-[240px]">等待辨識...</div>
                    </div>
                </div>
                <!-- AI 二值化前處理預覽（可調整閥值） -->
                <div class="flex items-center space-x-3">
                    <div class="flex flex-col items-end">
                        <div class="flex items-center space-x-2 mb-1">
                            <span class="text-[10px] text-slate-500">AI 二值化預覽</span>
                            <label class="flex items-center space-x-1.5 text-[10px] text-slate-400 cursor-pointer">
                                <span>閥值</span>
                                <input id="thresholdRange" type="range" min="0" max="255" value="120" oninput="__NV.onThresholdChange(this.value)" class="w-24 h-1 accent-cyan-500 cursor-pointer">
                                <span id="thresholdValue" class="font-mono text-cyan-300 w-6 text-right">120</span>
                            </label>
                        </div>
                        <div class="flex items-center space-x-2">
                            <!-- 目前使用的辨識模組／前處理變體名稱 -->
                            <div class="text-right leading-tight">
                                <div class="text-[9px] text-slate-500">辨識模組</div>
                                <div id="engineModuleLabel" class="text-[10px] font-mono text-cyan-300 max-w-[140px] truncate">等待辨識...</div>
                            </div>
                            <canvas id="previewCanvas" class="w-32 h-12 bg-slate-950 border border-slate-700 rounded object-contain"></canvas>
                        </div>
                    </div>
                </div>
            </div>

            <!-- 車輛資訊：自動帶入「車位管理」的車輛車牌／車位，並顯示進場／離場狀態 -->
            <div class="bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-x-6 gap-y-2 shrink-0">
                <div class="flex items-center space-x-2">
                    <i data-lucide="car-front" class="w-4 h-4 text-cyan-400"></i>
                    <span class="text-[11px] text-slate-400">車輛車牌</span>
                    <span id="vehPlate" class="font-mono font-bold text-sm text-white tracking-widest">—</span>
                </div>
                <div class="flex items-center space-x-2">
                    <span class="text-[11px] text-slate-400">車輛車位</span>
                    <select id="vehSpace" class="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 min-w-[160px]"></select>
                </div>
                <div class="flex items-center space-x-2">
                    <span class="text-[11px] text-slate-400">車輛狀態</span>
                    <span id="vehStatus" class="text-xs px-2.5 py-0.5 rounded-full border bg-slate-800 border-slate-700 text-slate-400">—</span>
                </div>
            </div>
        </section>

        <!-- 右側：自動辨識紀錄 (佔 4 欄，獨立捲動) -->
        <aside class="col-span-12 lg:col-span-4 flex flex-col bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden min-h-0">
            <div class="px-4 py-3 border-b border-slate-800 flex items-center justify-between bg-slate-900/50 shrink-0">
                <div class="flex items-center space-x-2">
                    <i data-lucide="history" class="w-4 h-4 text-cyan-400"></i>
                    <h2 class="font-semibold text-sm text-white">自動辨識紀錄</h2>
                    <span id="recordCount" class="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full">0</span>
                </div>
                <div class="flex items-center space-x-1">
                    <button onclick="__NV.openLearningPanel()" title="辨識學習式校正" class="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded-lg transition-colors">
                        <i data-lucide="brain-circuit" class="w-4 h-4"></i>
                    </button>
                    <button onclick="__NV.exportCSV()" title="匯出 CSV 報表" class="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded-lg transition-colors">
                        <i data-lucide="download" class="w-4 h-4"></i>
                    </button>
                    <button onclick="__NV.clearHistory()" title="清空紀錄" class="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition-colors">
                        <i data-lucide="trash-2" class="w-4 h-4"></i>
                    </button>
                </div>
            </div>

            <!-- 紀錄列表容器 -->
            <div id="historyList" class="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
                <div id="emptyHistory" class="h-full flex flex-col items-center justify-center text-center p-6 text-slate-500">
                    <i data-lucide="clipboard-list" class="w-10 h-10 mb-2 opacity-30"></i>
                    <p class="text-sm">等待自動偵測車牌...</p>
                </div>
            </div>
        </aside>

    </div><!-- /viewHome -->

    <!-- 白名單分頁：車輛可通行清單（僅存本機 localStorage，不上雲） -->
    <div id="viewWhitelist" class="hidden w-full h-full px-4 py-3 min-h-0 overflow-hidden">
        <section class="h-full flex flex-col bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden min-h-0">
            <div class="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-900/50 shrink-0">
                <div class="flex items-center space-x-2">
                    <i data-lucide="shield-check" class="w-4 h-4 text-cyan-400"></i>
                    <h2 class="font-semibold text-sm text-white">車輛白名單</h2>
                    <span id="whitelistCount" class="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full">0</span>
                </div>
                <div class="flex items-center space-x-1">
                    <button onclick="__NV.exportWhitelist()" title="匯出 JSON" class="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded-lg transition-colors">
                        <i data-lucide="download" class="w-4 h-4"></i>
                    </button>
                    <button onclick="document.getElementById('whitelistImportInput').click()" title="匯入 JSON" class="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded-lg transition-colors">
                        <i data-lucide="upload" class="w-4 h-4"></i>
                    </button>
                    <button onclick="__NV.clearWhitelist()" title="清空臨時手動登記車牌" class="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition-colors">
                        <i data-lucide="trash-2" class="w-4 h-4"></i>
                    </button>
                    <input type="file" id="whitelistImportInput" accept="application/json,.json" class="hidden" onchange="__NV.importWhitelist(event)">
                </div>
            </div>

            <!-- 新增車輛 -->
            <div class="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center gap-2 shrink-0">
                <input id="whitelistPlateInput" type="text" autocomplete="off" placeholder="車牌（例：ABC-1234）"
                       class="w-40 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500">
                <input id="whitelistNoteInput" type="text" autocomplete="off" placeholder="備註（選填，例：A 棟 5F 住戶）"
                       class="flex-1 min-w-[180px] bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500">
                <button onclick="__NV.addWhitelistEntry()" class="flex items-center space-x-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-all">
                    <i data-lucide="plus" class="w-3.5 h-3.5"></i>
                    <span>新增</span>
                </button>
            </div>

            <!-- 搜尋 -->
            <div class="px-4 py-3 shrink-0">
                <div class="relative">
                    <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2"></i>
                    <input id="whitelistSearch" type="text" autocomplete="off" oninput="__NV.renderWhitelist()" placeholder="搜尋車牌或備註..."
                           class="w-full bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-2 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-500">
                </div>
            </div>

            <!-- 白名單分類分頁（全部／社區車輛管理／訪客登記／臨時登記） -->
            <div class="px-4 pb-2 shrink-0">
                <div id="whitelistTabs" class="flex flex-wrap items-center gap-1.5">
                    <button type="button" data-wl-tab="all" class="px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition-colors">
                        全部<span data-wl-tab-count class="ml-1 text-slate-500">0</span>
                    </button>
                    <button type="button" data-wl-tab="community" class="px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition-colors">
                        社區車輛管理<span data-wl-tab-count class="ml-1 text-slate-500">0</span>
                    </button>
                    <button type="button" data-wl-tab="visitor" class="px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition-colors">
                        訪客登記<span data-wl-tab-count class="ml-1 text-slate-500">0</span>
                    </button>
                    <button type="button" data-wl-tab="manual" class="px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition-colors">
                        臨時登記<span data-wl-tab-count class="ml-1 text-slate-500">0</span>
                    </button>
                </div>
            </div>

            <!-- 白名單清單 -->
            <div id="whitelistList" class="flex-1 overflow-y-auto px-3 pb-3 space-y-2 min-h-0"></div>
        </section>
    </div>

    <!-- 設備分頁：柵門開啟／關閉狀態（進場／離場柵門；綠燈＝開啟、紅燈＝關閉） -->
    <div id="viewDevice" class="hidden w-full h-full px-4 py-3 min-h-0 overflow-hidden">
        <section class="h-full flex flex-col bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden min-h-0">
            <div class="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-900/50 shrink-0">
                <div class="flex items-center space-x-2">
                    <i data-lucide="door-open" class="w-4 h-4 text-cyan-400"></i>
                    <h2 class="font-semibold text-sm text-white">設備狀態</h2>
                    <span class="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full">柵門</span>
                </div>
                <button onclick="__NV.renderGates()" title="重新整理" class="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded-lg transition-colors">
                    <i data-lucide="refresh-cw" class="w-4 h-4"></i>
                </button>
            </div>
            <div class="flex-1 overflow-y-auto p-4 min-h-0">
                <!-- 硬體連線：LCUS 2 路繼電器（經在地服務控制序列埠） -->
                <div class="mb-4 bg-slate-950/70 border border-slate-800 rounded-2xl p-3">
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center space-x-2 min-w-0">
                            <i data-lucide="usb" class="w-4 h-4 text-cyan-400 shrink-0"></i>
                            <span class="text-xs font-semibold text-white shrink-0">硬體連線（LCUS 繼電器）</span>
                            <span id="gateHwBadge" class="text-[10px] px-2 py-0.5 rounded-full border border-slate-700 bg-slate-800 text-slate-300 shrink-0">未連線</span>
                        </div>
                        <button onclick="__NV.refreshGateHardware()" title="重新讀取埠與狀態" class="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded-lg transition-colors">
                            <i data-lucide="refresh-cw" class="w-4 h-4"></i>
                        </button>
                    </div>
                    <div class="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3">
                        <label class="flex flex-col gap-1">
                            <span class="text-[10px] text-slate-400">COM 埠</span>
                            <select id="gatePortSelect" class="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white">
                                <option value="">（未設定）</option>
                            </select>
                        </label>
                        <label class="flex flex-col gap-1">
                            <span class="text-[10px] text-slate-400">鮑率</span>
                            <select id="gateBaudSelect" class="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white">
                                <option value="9600">9600</option>
                                <option value="4800">4800</option>
                                <option value="19200">19200</option>
                                <option value="38400">38400</option>
                                <option value="57600">57600</option>
                                <option value="115200">115200</option>
                            </select>
                        </label>
                        <label class="flex flex-col gap-1">
                            <span class="text-[10px] text-slate-400">開門通道</span>
                            <select id="gateChGateSelect" class="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white">
                                <option value="1">CH1</option>
                                <option value="2">CH2</option>
                            </select>
                        </label>
                        <label class="flex flex-col gap-1">
                            <span class="text-[10px] text-slate-400">燈號通道</span>
                            <select id="gateChLightSelect" class="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white">
                                <option value="1">CH1</option>
                                <option value="2">CH2</option>
                            </select>
                        </label>
                    </div>
                    <div class="flex flex-wrap items-center gap-2 mt-3">
                        <button onclick="__NV.saveGateHardware()" class="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium transition-colors">儲存並測試</button>
                        <button onclick="__NV.testGateRelay(1)" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors">測 CH1</button>
                        <button onclick="__NV.testGateRelay(2)" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors">測 CH2</button>
                        <span id="gateHwHint" class="text-[10px] text-slate-500 flex-1 min-w-0 truncate"></span>
                    </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <!-- 進場柵門 -->
                    <div class="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 flex flex-col items-center">
                        <div class="flex items-center space-x-2 mb-5">
                            <i data-lucide="log-in" class="w-4 h-4 text-emerald-400"></i>
                            <span class="text-sm font-semibold text-white">進場柵門</span>
                        </div>
                        <div id="gateLightIn" class="w-20 h-20 rounded-full border-4 transition-all"></div>
                        <div id="gateTextIn" class="mt-4 text-base font-semibold text-slate-400">—</div>
                        <button id="gateBtnIn" onclick="__NV.toggleGate('in')" class="mt-4 px-5 py-1.5 rounded-lg text-xs font-semibold transition-colors">開啟柵門</button>
                    </div>
                    <!-- 離場柵門 -->
                    <div class="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 flex flex-col items-center">
                        <div class="flex items-center space-x-2 mb-5">
                            <i data-lucide="log-out" class="w-4 h-4 text-rose-400"></i>
                            <span class="text-sm font-semibold text-white">離場柵門</span>
                        </div>
                        <div id="gateLightOut" class="w-20 h-20 rounded-full border-4 transition-all"></div>
                        <div id="gateTextOut" class="mt-4 text-base font-semibold text-slate-400">—</div>
                        <button id="gateBtnOut" onclick="__NV.toggleGate('out')" class="mt-4 px-5 py-1.5 rounded-lg text-xs font-semibold transition-colors">開啟柵門</button>
                    </div>
                </div>
                <p class="text-[11px] text-slate-500 mt-4">綠燈＝柵門開啟、紅燈＝柵門關閉。開啟／關閉會透過在地服務對 LCUS 繼電器送出指令；白名單車牌辨識成功時會自動開啟對應方向的柵門。</p>
            </div>
        </section>
    </div>

    </div>

    <!-- 頁尾：分頁按鈕列（底部導覽；目前分頁「首頁」，另有「白名單」） -->
    <footer id="appTabbar" class="shrink-0 border-t border-slate-800 bg-slate-900/90 backdrop-blur-md z-40">
        <nav class="w-full px-4 h-12 flex items-center gap-2">
            <button id="tabBtnHome" onclick="__NV.switchTab('home')"
                    class="flex items-center space-x-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold border transition-all bg-cyan-600/20 text-cyan-300 border-cyan-500/30">
                <i data-lucide="home" class="w-4 h-4"></i>
                <span>首頁</span>
            </button>
            <button id="tabBtnWhitelist" onclick="__NV.switchTab('whitelist')"
                    class="flex items-center space-x-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold border transition-all text-slate-300 border-slate-700 hover:text-white hover:bg-slate-800">
                <i data-lucide="shield-check" class="w-4 h-4"></i>
                <span>白名單</span>
            </button>
            <button id="tabBtnDevice" onclick="__NV.switchTab('device')"
                    class="flex items-center space-x-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold border transition-all text-slate-300 border-slate-700 hover:text-white hover:bg-slate-800">
                <i data-lucide="door-open" class="w-4 h-4"></i>
                <span>設備</span>
            </button>
        </nav>
    </footer>

    <!-- 學習式校正管理面板（車牌字典／混淆表／訓練樣本，全部僅存本機） -->
    <div id="learningModal" class="hidden fixed inset-0 z-40 items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
        <div class="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div class="px-4 py-3 border-b border-slate-800 flex items-center justify-between shrink-0">
                <div class="flex items-center space-x-2">
                    <i data-lucide="brain-circuit" class="w-4 h-4 text-cyan-400"></i>
                    <h2 class="font-semibold text-sm text-white">辨識學習式校正</h2>
                </div>
                <button onclick="__NV.closeLearningPanel()" class="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors">
                    <i data-lucide="x" class="w-4 h-4"></i>
                </button>
            </div>
            <div class="p-4 space-y-4 overflow-y-auto">
                <!-- 學習統計 -->
                <div class="grid grid-cols-3 gap-2 text-center">
                    <div class="bg-slate-950/70 border border-slate-800 rounded-xl p-2">
                        <div class="text-[10px] text-slate-500">車牌字典</div>
                        <div id="statDict" class="text-lg font-mono font-bold text-cyan-300">0</div>
                    </div>
                    <div class="bg-slate-950/70 border border-slate-800 rounded-xl p-2">
                        <div class="text-[10px] text-slate-500">混淆規則</div>
                        <div id="statConfusion" class="text-lg font-mono font-bold text-emerald-300">0</div>
                    </div>
                    <div class="bg-slate-950/70 border border-slate-800 rounded-xl p-2">
                        <div class="text-[10px] text-slate-500">訓練樣本</div>
                        <div id="statSamples" class="text-lg font-mono font-bold text-amber-300">0</div>
                    </div>
                </div>

                <!-- 車牌字典編輯 -->
                <div>
                    <div class="text-xs text-slate-300 font-medium mb-1.5 flex items-center">
                        <i data-lucide="book-marked" class="w-3.5 h-3.5 mr-1.5 text-cyan-400"></i>車牌字典（每行一筆，供模糊比對校正）
                    </div>
                    <textarea id="dictTextarea" rows="5" placeholder="ABC-1234&#10;1051-K7" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-200 resize-none"></textarea>
                    <button onclick="__NV.saveDictionaryFromTextarea()" class="mt-2 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium transition-colors">儲存字典</button>
                </div>

                <!-- 學習資料操作 -->
                <div class="flex flex-wrap gap-2">
                    <button onclick="__NV.exportSamples()" class="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors">
                        <i data-lucide="download" class="w-3.5 h-3.5"></i><span>匯出訓練樣本</span>
                    </button>
                    <button onclick="__NV.exportLearningData()" class="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium transition-colors">
                        <i data-lucide="file-json" class="w-3.5 h-3.5"></i><span>匯出學習資料</span>
                    </button>
                    <button onclick="__NV.clearLearningData()" class="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/60 border border-rose-800/60 text-rose-300 text-xs font-medium transition-colors">
                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i><span>清空學習資料</span>
                    </button>
                </div>
                <p class="text-[10px] text-slate-500 leading-relaxed">所有學習資料僅儲存在本機（localStorage／IndexedDB），不會上傳雲端，符合車牌個資保護要求。</p>
            </div>
        </div>
    </div>

    <!-- 車牌修正對話框（供人工回饋學習，取代內嵌瀏覽器可能停用的 window.prompt） -->
    <div id="correctionModal" class="hidden fixed inset-0 z-50 items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
        <div class="w-full max-w-sm bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div class="px-4 py-3 border-b border-slate-800 flex items-center space-x-2">
                <i data-lucide="pencil" class="w-4 h-4 text-cyan-400"></i>
                <h2 class="font-semibold text-sm text-white">修正車牌號碼</h2>
            </div>
            <div class="p-4 space-y-3">
                <div class="text-xs text-slate-400">原始辨識：<span id="correctionOriginal" class="font-mono text-slate-200"></span></div>
                <input id="correctionInput" type="text" placeholder="輸入正確車牌，例如 ABC-1234" class="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono tracking-wider text-white uppercase focus:outline-none focus:border-cyan-500">
                <div class="flex gap-2">
                    <button onclick="__NV.confirmCorrection()" class="flex-1 px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-medium transition-colors">確認修正並學習</button>
                    <button onclick="__NV.closeCorrectionModal()" class="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-medium transition-colors">取消</button>
                </div>
            </div>
        </div>
    </div>

    <!-- 輕量級通知訊息容器 (Toast) -->
    <div id="toastContainer" class="fixed bottom-4 right-4 z-50 flex flex-col space-y-2 pointer-events-none"></div>

    `;

  var __instance = null;
  var __styleInjected = false;

  function injectStyle() {
    if (__styleInjected || document.getElementById('nwParkingV2Style')) { __styleInjected = true; return; }
    var s = document.createElement('style');
    s.id = 'nwParkingV2Style';
    s.textContent = STYLE;
    document.head.appendChild(s);
    __styleInjected = true;
  }

  // ==== 以下為 parking-v2.html 的主程式（逐字移植；包在函式內避免汙染全域） ====
  function bootParkingV2(opts) {
    var __nvEmbedded = !!(opts && opts.embedded);
    var __nvOnTabChange = (opts && typeof opts.onTabChange === 'function') ? opts.onTabChange : null;
    var __nvStorageHandler = null;


        // 初始化 Lucide 圖示
        function refreshIcons() {
            if (typeof lucide !== 'undefined') {
                lucide.createIcons();
            }
        }
        refreshIcons();

        // 系統設定與全域狀態
        let threshold = 120; // 二值化閥值（預設 120，可由介面滑桿調整）
        const STORAGE_COMMUNITY = 'csp_active_community_v1'; // 與「車道辨識」共用：目前使用中的社區 ID
        // 本機設定依「目前社區」分開存放：各社區各自獨立（社區 ID 讀取自 csp_active_community_v1）
        function scopeKey(base) { return base + '_' + (readActiveCommunityId() || 'default'); }
        let tesseractWorker = null;
        let currentMode = 'camera'; // 'camera' | 'rtsp-hls' | 'rtsp-snap' | 'upload'
        let loadedImage = null;
        let isProcessing = false;
        let isStartingCamera = false; // 避免同時多次 getUserMedia 造成裝置互搶
        let isAutoScanning = true;
        let autoScanTimer = null;
        let lastRecordedPlate = '';
        let lastRecordedTime = 0;
        let historyRecords = [];
        let hlsInstance = null;     // go2rtc HLS 播放器
        let snapshotTimer = null;   // go2rtc JPEG 快照輪詢
        let rtspSnapUrl = '';       // 目前 RTSP 攝影機的快照網址
        let rtspImage = null;       // 最新一張 RTSP 快照影像
        let currentPsm = '6';       // Tesseract 目前的分頁模式（6=單一區塊、7=單行）
        let zoom = 1;               // 顯示縮放倍率（1~4，車輛畫面拉近拉遠）
        let panX = 0.5, panY = 0.5; // 縮放取景中心（0~1；0.5 為置中）
        let liveRenderRAF = null;   // 即時影像重繪迴圈（放大時以畫布呈現）
        let dragging = false, dragSX = 0, dragSY = 0, dragPanX = 0.5, dragPanY = 0.5;
        let plateRegion = null;     // 目前偵測到的車牌區域（displayCanvas 像素座標），供綠色框選覆蓋層使用
        let plateDetectTimer = null; // 車牌區域偵測迴圈（與 OCR 解耦，持續更新綠框）
        let plateDictionary = [];   // 學習用車牌字典（已知車牌清單，存於 localStorage）
        let confusionTable = {};    // 學習用字元混淆表（觀察字元 → 正確字元次數，存於 localStorage）
        let frameVoteBuffer = [];   // 多幀投票緩衝（近期 OCR 車牌結果）
        let ocrPlateBox = null;     // 最近一次 OCR 得到的車牌文字座標（displayCanvas 像素座標），供綠框定位
        let ocrPlateBoxTime = 0;    // 上述 OCR 車牌座標的產生時間
        let lprServiceUrl = '';     // 在地 AI 車牌辨識服務位址（空字串＝停用，改用內建 Tesseract）
        let lprSvcCooldownUntil = 0; // 服務連線失敗後的冷卻截止時間（冷卻期內不重試，避免每次掃描久候逾時）
        let communityVehicles = [];   // 本社區「車位管理」的車輛資訊（車牌／車位／品牌／類型），來自本機快取
        let communityVehiclesKnown = false; // 是否已取得「車位管理」車輛快取（key 存在才算已知，避免未同步時誤刪白名單）
        let communityVisitors = [];   // 本社區「訪客登記」已核准且有車牌的訪客（來自本機快取）
        let communityVisitorsKnown = false; // 是否已取得「訪客登記」快取（key 存在才算已知）
        let plateVehicleMap = {};     // 正規化車牌 → 車輛資訊（供自動帶入車位）
        let camDirections = {};       // 各攝影機為「進場」或「離場」，依社區分開存放
        let currentCamDirection = 'in'; // 目前影像來源的車輛狀態（in=進場、out=離場）
        let activeCamKey = '__local__'; // 目前影像來源對應的攝影機設定鍵
        let vehCurrentPlate = '';     // 車輛資訊區目前顯示的車牌
        const LPR_SERVICE_TIMEOUT_MS = 15000; // 呼叫在地 AI 服務的逾時（毫秒）。送整張畫面時服務會自動多區域裁切，耗時較長，故放寬逾時
        const LPR_SERVICE_COOLDOWN_MS = 20000; // 服務連線失敗後的冷卻時間（毫秒）

        // DOM 元素參照
        const videoFeed = document.getElementById('videoFeed');
        const displayCanvas = document.getElementById('displayCanvas');
        const plateOverlay = document.getElementById('plateOverlay');
        const previewCanvas = document.getElementById('previewCanvas');
        const previewCtx = previewCanvas.getContext('2d');
        const cameraFallback = document.getElementById('cameraFallback');
        const scanOverlay = document.getElementById('scanOverlay');
        const progressText = document.getElementById('progressText');
        const engineStatus = document.getElementById('engineStatus');
        const autoScanBadge = document.getElementById('autoScanBadge');
        const btnToggleAuto = document.getElementById('btnToggleAuto');
        const currentPlateDisplay = document.getElementById('currentPlateDisplay');
        const confidenceBar = document.getElementById('confidenceBar');
        const confidenceText = document.getElementById('confidenceText');
        const rawOcrOutput = document.getElementById('rawOcrOutput');
        const engineModuleLabel = document.getElementById('engineModuleLabel');
        const historyList = document.getElementById('historyList');
        const recordCount = document.getElementById('recordCount');
        const aiStatusBadge = document.getElementById('aiStatusBadge');
        const lprSvcUrlInput = document.getElementById('lprSvcUrl');
        const lprSvcHint = document.getElementById('lprSvcHint');

        /**
         * 1. 顯示右下角提示訊息 (取代 alert)
         */
        function showToast(message, type = 'info') {
            const container = document.getElementById('toastContainer');
            if (!container) return;

            const toast = document.createElement('div');
            const colorClass = type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
                : type === 'error'
                    ? 'bg-rose-950/90 border-rose-500/40 text-rose-200'
                    : 'bg-slate-900/95 border-slate-700 text-slate-200';

            toast.className = `px-4 py-2.5 rounded-xl border text-xs font-medium shadow-xl backdrop-blur-md transition-all duration-300 ${colorClass}`;
            toast.textContent = message;
            container.appendChild(toast);

            setTimeout(() => {
                toast.style.opacity = '0';
                toast.style.transform = 'translateY(8px)';
                setTimeout(() => toast.remove(), 300);
            }, 3000);
        }

        /**
         * 2. 初始化 Tesseract.js OCR 引擎並啟動自動辨識排程
         */
        async function initOCR() {
            try {
                if (typeof Tesseract === 'undefined') {
                    throw new Error('Tesseract.js 載入失敗，請檢查網路連線');
                }
                engineStatus.className = "flex items-center text-xs px-3 py-1 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20";
                engineStatus.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400 mr-2 animate-pulse"></span>辨識引擎載入中...`;

                tesseractWorker = await Tesseract.createWorker('eng');
                await tesseractWorker.setParameters({
                    // 不使用 tessedit_char_whitelist：Tesseract 5 的 LSTM 引擎在字元白名單下常辨識失敗
                    // user_defined_dpi 必須設定，否則 Tesseract 會以 70dpi 推估而嚴重降低辨識率
                    tessedit_pageseg_mode: '6',
                    user_defined_dpi: '300'
                });

                engineStatus.className = "flex items-center text-xs px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
                engineStatus.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400 mr-2"></span>辨識引擎已就緒`;

                startAutoScanTimer();
            } catch (error) {
                console.error('初始化 OCR 引擎失敗:', error);
                engineStatus.className = "flex items-center text-xs px-3 py-1 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20";
                engineStatus.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-400 mr-2"></span>引擎載入失敗`;
                showToast('OCR 引擎初始化失敗，請確認網路連線後重新整理', 'error');
                // 即使 Tesseract 載入失敗仍啟動掃描排程：已設定在地 AI 服務時可照常辨識
                startAutoScanTimer();
            }
        }

        /**
         * 2-1. 啟動每 2.5 秒自動辨識一次（Tesseract 與在地 AI 服務皆適用）
         */
        function startAutoScanTimer() {
            if (autoScanTimer) clearInterval(autoScanTimer);
            autoScanTimer = setInterval(() => {
                if (!isAutoScanning || isProcessing) return;
                const live = (currentMode === 'camera' || currentMode === 'rtsp-hls') ? videoFeed.videoWidth > 0
                    : currentMode === 'rtsp-snap' ? !!rtspImage : false;
                if (live) processCurrentFrame(true);
            }, 2500);
        }

        /**
         * 3. 啟動本機攝影機即時影像（可指定裝置）
         * 遇到裝置被占用時會以遞增延遲重試；exact 裝置失敗則放寬為一般視訊限制。
         */
        async function startCamera(deviceId) {
            if (isStartingCamera) return; // 已有請求進行中，忽略重複觸發
            isStartingCamera = true;
            try {
                if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                    throw new Error('瀏覽器不支援攝影機存取');
                }
                // 先完整釋放目前持有的串流（RTSP／本機鏡頭），避免「自己占用自己」
                stopRtspPlayback();
                let videoConstraints = deviceId
                    ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
                    : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } };
                const stream = await requestCameraStream(videoConstraints);
                videoFeed.srcObject = stream;
                videoFeed.classList.remove('hidden');
                cameraFallback.classList.add('hidden');
                currentMode = 'camera';
                applyCamDirection('__local__'); // 本機鏡頭預設為進場
                applyZoomView();
                refreshLocalCameras();
            } catch (error) {
                console.error('無法啟動攝影機:', error);
                videoFeed.classList.add('hidden');
                const name = error && error.name;
                let msg = '無法開啟攝影機，請選擇其他來源或改用圖片測試';
                if (name === 'NotReadableError' || name === 'TrackStartError') {
                    msg = '攝影機被其他程式或分頁占用，請先關閉（如視訊會議、其他瀏覽器分頁）再重試';
                } else if (name === 'NotAllowedError' || name === 'SecurityError') {
                    msg = '攝影機權限被拒絕，請於瀏覽器允許存取後重試（需 HTTPS 或 localhost）';
                } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
                    msg = '找不到指定攝影機，請於「選擇來源」重新選擇';
                }
                showToast(msg, 'error');
                openSourcePicker();
            } finally {
                isStartingCamera = false;
            }
        }

        /**
         * 3-0. 取得攝影機串流：針對裝置被占用（NotReadableError）等暫時性錯誤以遞增延遲重試；
         *   若因 exact 裝置限制失敗（OverconstrainedError）則放寬為一般視訊限制後重試。
         */
        async function requestCameraStream(videoConstraints) {
            const delays = [0, 800, 1600, 2400];
            let lastErr = null;
            for (let i = 0; i < delays.length; i++) {
                if (delays[i]) await new Promise(r => setTimeout(r, delays[i]));
                try {
                    return await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
                } catch (err) {
                    lastErr = err;
                    const n = err && err.name;
                    // 權限／找不到裝置：重試無用，直接拋出
                    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'NotFoundError') throw err;
                    // exact 裝置無法滿足：放寬限制再試
                    if (n === 'OverconstrainedError' && videoConstraints && videoConstraints.deviceId) {
                        videoConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };
                    }
                    // NotReadableError / TrackStartError / AbortError：裝置占用中，繼續下一輪延遲重試
                }
            }
            throw lastErr || new Error('無法取得攝影機串流');
        }

        /**
         * 3-1. 影像來源選擇面板
         */
        function openSourcePicker() {
            refreshLocalCameras();
            loadLaneCamerasIntoPicker();
            cameraFallback.classList.remove('hidden');
            toggleZoomControls(false);
            refreshIcons();
        }
        function closeSourcePicker() {
            cameraFallback.classList.add('hidden');
            toggleZoomControls(true);
        }
        // 顯示／隱藏縮放控制列
        function toggleZoomControls(show) {
            const el = document.getElementById('zoomControls');
            if (!el) return;
            el.classList.toggle('hidden', !show);
        }

        // 列舉本機攝影機並填入下拉選單（需先取得權限才會顯示裝置名稱）
        async function refreshLocalCameras() {
            const sel = document.getElementById('localCamSelect');
            if (!sel) return;
            try {
                if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) throw new Error('no api');
                const devices = await navigator.mediaDevices.enumerateDevices();
                const cams = devices.filter(d => d.kind === 'videoinput');
                sel.innerHTML = '';
                if (!cams.length) {
                    sel.innerHTML = '<option value="">未偵測到本機攝影機</option>';
                    return;
                }
                cams.forEach((c, i) => {
                    const opt = document.createElement('option');
                    opt.value = c.deviceId;
                    opt.textContent = c.label || `攝影機 ${i + 1}`;
                    sel.appendChild(opt);
                });
            } catch (e) {
                sel.innerHTML = '<option value="">無法列舉攝影機</option>';
            }
        }
        async function useSelectedLocalCamera() {
            const sel = document.getElementById('localCamSelect');
            const deviceId = sel ? sel.value : '';
            if (!deviceId) { showToast('請先選擇一台本機攝影機', 'error'); return; }
            await startCamera(deviceId);
        }

        // 讀取「車道辨識 → 車道設定」儲存的攝影機（本機快取）
        function readActiveCommunityId() {
            try { return String(localStorage.getItem(STORAGE_COMMUNITY) || '').trim(); } catch (_e) { return ''; }
        }
        function loadLaneCameras() {
            const cid = readActiveCommunityId() || 'default';
            let list = null;
            try { list = JSON.parse(localStorage.getItem('lpr_lane_cam_' + cid) || 'null'); } catch (_e) { list = null; }
            if (!Array.isArray(list)) return [];
            return list.filter(c => c && typeof c === 'object');
        }
        // 由攝影機設定推導 go2rtc 的 HLS／快照網址
        function laneCamBase(c) {
            return String((c && c.host) || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
        }
        function laneCamSrc(c) {
            return String((c && c.src) || '').trim() || 'camera1';
        }
        function laneCamHls(c) {
            const host = laneCamBase(c);
            return host ? ('http://' + host + '/api/stream.m3u8?src=' + encodeURIComponent(laneCamSrc(c))) : '';
        }
        function laneCamSnap(c) {
            const host = laneCamBase(c);
            return host ? ('http://' + host + '/api/frame.jpeg?src=' + encodeURIComponent(laneCamSrc(c))) : '';
        }
        function loadLaneCamerasIntoPicker() {
            const sel = document.getElementById('rtspCamSelect');
            const hint = document.getElementById('rtspHint');
            if (!sel) return;
            const cams = loadLaneCameras();
            sel.innerHTML = '';
            if (!cams.length) {
                sel.innerHTML = '<option value="">未找到車道辨識攝影機</option>';
                if (hint) hint.textContent = '未找到設定；請先在「車道辨識 → 車道設定」新增 RTSP 攝影機（本頁讀取本機快取 lpr_lane_cam_' + (readActiveCommunityId() || 'default') + '）。';
                syncCamDirectionSelect();
                return;
            }
            cams.forEach((c, i) => {
                const opt = document.createElement('option');
                opt.value = String(i);
                opt.textContent = (c.name || ('攝影機 ' + (i + 1))) + (laneCamBase(c) ? ' · ' + laneCamBase(c) : ' · 未設定主機');
                sel.appendChild(opt);
            });
            if (hint) hint.textContent = location.protocol === 'https:'
                ? '本頁以 HTTPS 開啟，瀏覽器會阻擋對內網 HTTP（go2rtc）的請求；請改以 http://localhost 開啟本頁。'
                : '讀取「車道辨識 → 車道設定」新增的攝影機（本機快取）。瀏覽器無法直讀 RTSP，將透過 go2rtc 的 HLS／快照播放。';
            syncCamDirectionSelect();
        }
        async function useSelectedRtspCamera() {
            const sel = document.getElementById('rtspCamSelect');
            const idx = sel ? parseInt(sel.value, 10) : NaN;
            const cams = loadLaneCameras();
            if (!(idx >= 0) || !cams[idx]) { showToast('請先選擇一台有效的攝影機', 'error'); return; }
            const hlsUrl = laneCamHls(cams[idx]);
            if (!hlsUrl) { showToast('此攝影機未設定 go2rtc 主機，請先在車道設定補齊', 'error'); return; }
            applyCamDirection(laneCamKey(cams[idx])); // 套用此攝影機的進場／離場設定
            closeSourcePicker();
            videoFeed.classList.remove('hidden');
            playRtsp(hlsUrl, laneCamSnap(cams[idx]));
        }

        /* ------------------------------------------------------------------
         * 12-0. 車輛資訊：自動帶入「車位管理」的車輛（車牌／車位）與進場／離場狀態
         *   車位資料由車位管理模組同步至本機快取 ps_vehicles_<社區ID>；
         *   攝影機的進場／離場設定存於本機 csp_cam_direction_<社區ID>，各社區獨立。
         * ------------------------------------------------------------------ */
        const STORAGE_VEHICLES = 'ps_vehicles';      // 車位管理同步的車輛快取（實際鍵名再加社區後綴）
        const STORAGE_VISITORS = 'csp_visitor_plates'; // 訪客登記已核准車牌快取（實際鍵名再加社區後綴）
        const STORAGE_CAM_DIR = 'csp_cam_direction'; // 攝影機進場／離場設定（實際鍵名再加社區後綴）

        function escHtml(v) {
            return String(v == null ? '' : v).replace(/[&<>"']/g, ch => (
                { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
            ));
        }

        // 車牌正規化：僅保留英數字，方便比對（忽略大小寫與符號）
        function normalizePlateKey(p) {
            return String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        }

        // 載入本社區「車位管理」同步的車輛資訊，並建立車牌 → 車輛對照
        function loadCommunityVehicles() {
            let raw = null;
            try { raw = localStorage.getItem(scopeKey(STORAGE_VEHICLES)); } catch (_e) { raw = null; }
            communityVehiclesKnown = (raw !== null); // key 存在才視為已知（避免在未同步時誤刪白名單）
            let list = null;
            try { list = JSON.parse(raw || 'null'); } catch (_e) { list = null; }
            communityVehicles = Array.isArray(list) ? list.filter(v => v && typeof v === 'object') : [];
            plateVehicleMap = {};
            communityVehicles.forEach(v => {
                const key = normalizePlateKey(v.plate);
                if (key && !plateVehicleMap[key]) plateVehicleMap[key] = v;
            });
            // 同步將本社區車輛車牌帶入白名單（社區車輛管理）
            syncCommunityVehiclesToWhitelist();
        }

        // 載入本社區「訪客登記」已核准且有車牌的訪客，帶入白名單（訪客登記分類）
        function loadCommunityVisitors() {
            let raw = null;
            try { raw = localStorage.getItem(scopeKey(STORAGE_VISITORS)); } catch (_e) { raw = null; }
            communityVisitorsKnown = (raw !== null);
            let list = null;
            try { list = JSON.parse(raw || 'null'); } catch (_e) { list = null; }
            communityVisitors = Array.isArray(list) ? list.filter(v => v && typeof v === 'object') : [];
            syncVisitorsToWhitelist();
        }

        // 載入各攝影機的進場／離場設定
        function loadCamDirections() {
            let map = null;
            try { map = JSON.parse(localStorage.getItem(scopeKey(STORAGE_CAM_DIR)) || 'null'); } catch (_e) { map = null; }
            camDirections = (map && typeof map === 'object') ? map : {};
        }

        function saveCamDirections() {
            try { localStorage.setItem(scopeKey(STORAGE_CAM_DIR), JSON.stringify(camDirections)); } catch (_e) {}
        }

        // 由攝影機物件取得設定鍵（以名稱優先，其次來源；本機鏡頭固定為 __local__）
        function laneCamKey(c) {
            return String((c && (c.name || c.src)) || '__lane__').trim() || '__lane__';
        }

        // 重新填入「車輛車位」下拉選項（來自本社區車位管理的車位；無資料時可手動選擇）
        function renderVehicleSpaceOptions() {
            const sel = document.getElementById('vehSpace');
            if (!sel) return;
            const seen = {};
            const opts = ['<option value="">（未設定）</option>'];
            communityVehicles.forEach(v => {
                const no = String(v.spaceNo || '').trim();
                if (!no || seen[no]) return;
                seen[no] = 1;
                opts.push('<option value="' + escHtml(no) + '">' + escHtml(no) + (v.plate ? '（' + escHtml(v.plate) + '）' : '') + '</option>');
            });
            sel.innerHTML = opts.join('');
        }

        // 更新車輛狀態徽章（進場／離場）
        function renderVehicleStatus() {
            const el = document.getElementById('vehStatus');
            if (!el) return;
            const isOut = currentCamDirection === 'out';
            el.textContent = isOut ? '離場' : '進場';
            el.className = 'text-xs px-2.5 py-0.5 rounded-full border ' + (isOut
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300');
        }

        // 依辨識到的車牌更新車輛資訊區：自動帶入車位（找不到則留空供手動選擇）
        // force=true 時即使車牌未變也重新帶入（用於車位資料重新載入後）
        function updateVehiclePanel(plate, force) {
            const plateEl = document.getElementById('vehPlate');
            const sel = document.getElementById('vehSpace');
            const next = String(plate || '');
            if (plate !== undefined && (force || next !== vehCurrentPlate)) {
                vehCurrentPlate = next;
                if (plateEl) plateEl.textContent = next || '—';
                const v = plateVehicleMap[normalizePlateKey(next)];
                if (sel) sel.value = (v && v.spaceNo) ? String(v.spaceNo) : '';
            }
            renderVehicleStatus();
        }

        // 取得目前車輛資訊區的車位（供寫入紀錄）
        function currentVehicleSpace() {
            const sel = document.getElementById('vehSpace');
            return sel ? String(sel.value || '') : '';
        }

        // 套用某攝影機的進場／離場設定為目前車輛狀態
        function applyCamDirection(key) {
            activeCamKey = key || '__local__';
            currentCamDirection = camDirections[activeCamKey] === 'out' ? 'out' : 'in';
            renderVehicleStatus();
        }

        // 目前「選擇來源」面板所指的攝影機設定鍵
        function selectedLaneCamKey() {
            const cams = loadLaneCameras();
            const sel = document.getElementById('rtspCamSelect');
            const idx = sel ? parseInt(sel.value, 10) : NaN;
            return (idx >= 0 && cams[idx]) ? laneCamKey(cams[idx]) : '__lane__';
        }

        // 同步「選擇來源」面板中進場／離場下拉的顯示
        function syncCamDirectionSelect() {
            const sel = document.getElementById('camDirectionSelect');
            if (!sel) return;
            sel.value = camDirections[selectedLaneCamKey()] === 'out' ? 'out' : 'in';
        }

        // 變更進場／離場設定：存檔並套用（若為目前使用中的攝影機則立即更新狀態）
        function onCamDirectionChange(value) {
            const key = selectedLaneCamKey();
            camDirections[key] = (value === 'out') ? 'out' : 'in';
            saveCamDirections();
            if (key === activeCamKey) { currentCamDirection = camDirections[key]; renderVehicleStatus(); }
            showToast(`已設定此攝影機為「${camDirections[key] === 'out' ? '離場' : '進場'}」攝影機`, 'success');
        }

        // 停止所有串流 / 本機攝影機
        function stopRtspPlayback() {
            stopLiveRender();
            if (hlsInstance) { try { hlsInstance.destroy(); } catch (_e) {} hlsInstance = null; }
            if (snapshotTimer) { clearInterval(snapshotTimer); snapshotTimer = null; }
            rtspImage = null;
            if (videoFeed.srcObject) {
                try { videoFeed.srcObject.getTracks().forEach(t => t.stop()); } catch (_e) {}
                videoFeed.srcObject = null;
            }
            if (videoFeed.tagName === 'VIDEO') { try { videoFeed.removeAttribute('src'); } catch (_e) {} }
        }

        // 播放 go2rtc HLS；失敗時自動退回 JPEG 快照
        function playRtsp(hlsUrl, snapUrl) {
            stopRtspPlayback();
            rtspSnapUrl = snapUrl || '';
            currentMode = 'rtsp-hls';
            if (window.Hls && window.Hls.isSupported()) {
                hlsInstance = new window.Hls({ liveDurationInfinity: true, lowLatencyMode: true });
                hlsInstance.on(window.Hls.Events.ERROR, (evt, data) => {
                    if (data && data.fatal) { console.warn('HLS 播放失敗，改用 JPEG 快照', data.type); startSnapshotMode(); }
                });
                hlsInstance.loadSource(hlsUrl);
                hlsInstance.attachMedia(videoFeed);
                showToast('已載入 go2rtc HLS 串流', 'success');
            } else if (videoFeed.canPlayType('application/vnd.apple.mpegurl')) {
                videoFeed.src = hlsUrl;
                videoFeed.play().catch(() => startSnapshotMode());
                showToast('已載入 HLS 串流（原生播放）', 'success');
            } else {
                startSnapshotMode();
            }
            applyZoomView();
        }

        // go2rtc JPEG 快照輪詢（HLS 不可用時的備援）
        function startSnapshotMode() {
            if (hlsInstance) { try { hlsInstance.destroy(); } catch (_e) {} hlsInstance = null; }
            if (!rtspSnapUrl) { showToast('無法取得影像：缺少 go2rtc 快照網址', 'error'); return; }
            currentMode = 'rtsp-snap';
            videoFeed.classList.add('hidden');
            applyZoomView();
            if (snapshotTimer) clearInterval(snapshotTimer);
            const grab = () => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    rtspImage = img;
                    if (currentMode === 'rtsp-snap') drawToCanvas(img);
                };
                img.onerror = () => { /* 忽略單次讀取失敗 */ };
                img.src = rtspSnapUrl + (rtspSnapUrl.includes('?') ? '&' : '?') + '_t=' + Date.now();
            };
            grab();
            snapshotTimer = setInterval(grab, 1000);
            showToast('已改用 go2rtc JPEG 快照模式', 'success');
        }

        /**
         * 4. 切換自動連續辨識開關
         */
        function toggleAutoScan() {
            isAutoScanning = !isAutoScanning;
            if (isAutoScanning) {
                autoScanBadge.className = "flex items-center text-xs px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
                autoScanBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-400 mr-2 animate-ping"></span>自動辨識運行中`;
                btnToggleAuto.innerHTML = `<i data-lucide="pause" class="w-3.5 h-3.5"></i><span>暫停自動</span>`;
            } else {
                autoScanBadge.className = "flex items-center text-xs px-3 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700";
                autoScanBadge.innerHTML = `<span class="w-2 h-2 rounded-full bg-slate-500 mr-2"></span>已暫停自動辨識`;
                btnToggleAuto.innerHTML = `<i data-lucide="play" class="w-3.5 h-3.5"></i><span>恢復自動</span>`;
            }
            refreshIcons();
        }

        /**
         * 5. 處理圖片上傳測試
         */
        function handleImageUpload(event) {
            const file = event.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = function(e) {
                const img = new Image();
                img.onload = function() {
                    stopRtspPlayback();
                    loadedImage = img;
                    currentMode = 'upload';
                    videoFeed.classList.add('hidden');
                    cameraFallback.classList.add('hidden');
                    applyZoomView();
                    drawToCanvas(img);
                    processCurrentFrame(false);
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        }

        /**
         * 6. 將影像或影片畫面繪製到 displayCanvas
         * 依 zoom／pan 取景：放大時裁切來源子區域再放大填滿畫布，
         * 如此顯示、預覽與辨識都使用同一份「拉近後」的影像，效果同步。
         */
        function drawToCanvas(source) {
            const width = source.videoWidth || source.naturalWidth || source.width;
            const height = source.videoHeight || source.naturalHeight || source.height;
            if (!width || !height) return;

            displayCanvas.width = width;
            displayCanvas.height = height;
            const ctx = displayCanvas.getContext('2d');
            const z = Math.max(1, zoom);
            if (z <= 1.001) {
                ctx.drawImage(source, 0, 0, width, height);
                return;
            }
            const sw = width / z;
            const sh = height / z;
            const sx = Math.max(0, Math.min(width - sw, (width - sw) * panX));
            const sy = Math.max(0, Math.min(height - sh, (height - sh) * panY));
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(source, sx, sy, sw, sh, 0, 0, width, height);
        }

        /**
         * 6-0. 車牌自動框選覆蓋層：將偵測到的車牌區域以綠色搜尋框標示於顯示畫布上。
         * 覆蓋層為獨立畫布，不污染 displayCanvas 的像素，因此不影響辨識與快照。
         */
        function drawPlateOverlay() {
            if (!plateOverlay) return;
            const stage = document.getElementById('stage');
            if (!stage || !plateRegion || !displayCanvas.width || displayCanvas.classList.contains('hidden')) {
                plateOverlay.classList.add('hidden');
                return;
            }
            // 讓覆蓋層的可視範圍與顯示畫布完全對齊（置中留黑邊時仍精準對位）
            const cRect = displayCanvas.getBoundingClientRect();
            const sRect = stage.getBoundingClientRect();
            if (!cRect.width || !cRect.height) {
                plateOverlay.classList.add('hidden');
                return;
            }
            plateOverlay.style.left = (cRect.left - sRect.left) + 'px';
            plateOverlay.style.top = (cRect.top - sRect.top) + 'px';
            plateOverlay.style.width = cRect.width + 'px';
            plateOverlay.style.height = cRect.height + 'px';
            // 覆蓋層解析度與顯示畫布一致，框選座標才能 1:1 對應
            if (plateOverlay.width !== displayCanvas.width || plateOverlay.height !== displayCanvas.height) {
                plateOverlay.width = displayCanvas.width;
                plateOverlay.height = displayCanvas.height;
            }
            const octx = plateOverlay.getContext('2d');
            octx.clearRect(0, 0, plateOverlay.width, plateOverlay.height);

            const x = Math.max(0, Math.round(plateRegion.x));
            const y = Math.max(0, Math.round(plateRegion.y));
            const w = Math.min(plateOverlay.width - x, Math.round(plateRegion.w));
            const h = Math.min(plateOverlay.height - y, Math.round(plateRegion.h));
            if (w <= 0 || h <= 0) {
                plateOverlay.classList.add('hidden');
                return;
            }
            plateOverlay.classList.remove('hidden');
            // 綠色搜尋框
            const lw = Math.max(2, Math.round(plateOverlay.width / 320));
            octx.lineWidth = lw;
            octx.strokeStyle = '#22c55e';
            octx.strokeRect(x, y, w, h);
        }

        // 持續偵測車牌區域並更新綠框（與 OCR 流程解耦，綠框才能穩定、即時顯示）
        function tickPlateDetect() {
            let region = null;
            try {
                if (!displayCanvas.classList.contains('hidden') && displayCanvas.width && displayCanvas.height) {
                    region = detectPlateRegion(displayCanvas);
                }
            } catch (_e) {
                region = null;
            }
            // 剛完成 OCR 且得到車牌文字座標時優先採用（比幾何偵測準確），時效過後才用幾何偵測
            const freshOcrBox = ocrPlateBox && (Date.now() - ocrPlateBoxTime) < 3000;
            plateRegion = freshOcrBox ? ocrPlateBox : region;
            drawPlateOverlay();
        }
        function startPlateDetectLoop() {
            if (plateDetectTimer) return;
            plateDetectTimer = setInterval(tickPlateDetect, 350);
        }

        /**
         * 6-1. 縮放控制：滑桿／滾輪／拖曳取景
         */
        // 依目前模式更新顯示面：即時影像改以畫布呈現（才能縮放），video 僅作取像來源
        function applyZoomView() {
            const live = (currentMode === 'camera' || currentMode === 'rtsp-hls');
            displayCanvas.classList.remove('hidden');
            videoFeed.classList.add('invisible');
            ocrPlateBox = null;       // 來源／縮放改變後，先前的 OCR 車牌座標即失效
            ocrPlateBoxTime = 0;
            toggleZoomControls(true);
            if (live) startLiveRender(); else stopLiveRender();
        }
        // 即時影像重繪迴圈
        function startLiveRender() {
            if (liveRenderRAF) return;
            const loop = () => {
                if (!(currentMode === 'camera' || currentMode === 'rtsp-hls')) { liveRenderRAF = null; return; }
                if (videoFeed.videoWidth) drawToCanvas(videoFeed);
                liveRenderRAF = requestAnimationFrame(loop);
            };
            liveRenderRAF = requestAnimationFrame(loop);
        }
        function stopLiveRender() {
            if (liveRenderRAF) { cancelAnimationFrame(liveRenderRAF); liveRenderRAF = null; }
        }
        // 依目前模式重繪一張目前畫面（縮放／拖曳後即時更新）
        function redrawCurrentFrame() {
            if (currentMode === 'camera' || currentMode === 'rtsp-hls') {
                if (videoFeed.videoWidth) drawToCanvas(videoFeed);
            } else if (currentMode === 'rtsp-snap') {
                if (rtspImage) drawToCanvas(rtspImage);
            } else if (loadedImage) {
                drawToCanvas(loadedImage);
            }
            drawPlateOverlay();
        }
        // 以目前畫布內容重建二值化預覽，使預覽與顯示同步
        function refreshPreviewFromCanvas() {
            if (!displayCanvas.width || !displayCanvas.height) return;
            const built = buildPlateCandidates(displayCanvas);
            updatePreview(built.candidates[0].canvas);
            setEngineModule();
            drawPlateOverlay();
        }
        function updateZoomUI() {
            const r = document.getElementById('zoomRange');
            if (r) r.value = String(zoom);
            const v = document.getElementById('zoomValue');
            if (v) v.textContent = zoom.toFixed(1) + 'x';
        }
        function onZoomChange(value) {
            let z = parseFloat(value);
            if (!(z >= 1 && z <= 4)) z = 1;
            zoom = Math.round(z * 10) / 10;
            applyZoomView();
            updateZoomUI();
            redrawCurrentFrame();
            refreshPreviewFromCanvas();
        }
        function nudgeZoom(delta) {
            zoom = Math.max(1, Math.min(4, Math.round((zoom + delta) * 10) / 10));
            applyZoomView();
            updateZoomUI();
            redrawCurrentFrame();
            refreshPreviewFromCanvas();
        }
        function resetZoom() {
            zoom = 1; panX = 0.5; panY = 0.5;
            applyZoomView();
            updateZoomUI();
            redrawCurrentFrame();
            refreshPreviewFromCanvas();
        }
        // 綁定滾輪縮放與拖曳取景
        function bindZoomInteractions() {
            const stage = document.getElementById('stage');
            if (!stage) return;
            stage.addEventListener('wheel', (e) => {
                if (!cameraFallback.classList.contains('hidden')) return; // 來源面板開啟時不縮放
                if (zoom <= 1 && e.deltaY > 0) return; // 已最小且要縮小則交還頁面捲動
                e.preventDefault();
                nudgeZoom(e.deltaY < 0 ? 0.25 : -0.25);
            }, { passive: false });
            stage.addEventListener('pointerdown', (e) => {
                if (zoom <= 1.001 || !cameraFallback.classList.contains('hidden')) return;
                dragging = true;
                dragSX = e.clientX; dragSY = e.clientY;
                dragPanX = panX; dragPanY = panY;
                try { stage.setPointerCapture(e.pointerId); } catch (_e) {}
            });
            stage.addEventListener('pointermove', (e) => {
                if (!dragging) return;
                const rect = stage.getBoundingClientRect();
                if (!rect.width || !rect.height) return;
                panX = Math.max(0, Math.min(1, dragPanX - (e.clientX - dragSX) / rect.width));
                panY = Math.max(0, Math.min(1, dragPanY - (e.clientY - dragSY) / rect.height));
                redrawCurrentFrame();
            });
            const endDrag = () => {
                if (!dragging) return;
                dragging = false;
                refreshPreviewFromCanvas();
            };
            stage.addEventListener('pointerup', endDrag);
            stage.addEventListener('pointercancel', endDrag);
        }

        /**
         * 7. 影像前處理工具
         */
        // 產生二值化畫布：先放大，再以指定閥值灰階二值化（invert=true 反色，處理淺字深底）
        function buildPreprocessed(sourceCanvas, th, scale, invert) {
            th = (typeof th === 'number') ? th : threshold;
            scale = (typeof scale === 'number') ? scale : 2;
            const pCanvas = document.createElement('canvas');
            pCanvas.width = Math.max(1, Math.min(Math.round(sourceCanvas.width * scale), 2560));
            pCanvas.height = Math.max(1, Math.min(Math.round(sourceCanvas.height * scale), 1440));
            const pCtx = pCanvas.getContext('2d');
            pCtx.imageSmoothingEnabled = true;
            pCtx.imageSmoothingQuality = 'high';
            pCtx.drawImage(sourceCanvas, 0, 0, pCanvas.width, pCanvas.height);

            const imgData = pCtx.getImageData(0, 0, pCanvas.width, pCanvas.height);
            const data = imgData.data;
            for (let i = 0; i < data.length; i += 4) {
                const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                const on = invert ? (gray < th) : (gray >= th);
                const v = on ? 255 : 0;
                data[i] = v; data[i + 1] = v; data[i + 2] = v;
            }
            pCtx.putImageData(imgData, 0, 0);
            return pCanvas;
        }

        // 在影像四周加上白色留白：Tesseract 對貼邊的文字辨識率較差，留白可顯著改善
        function padCanvas(src, padRatio) {
            if (!src || !src.width || !src.height) return src;
            const p = Math.max(6, Math.round(Math.min(src.width, src.height) * (padRatio || 0.15)));
            const c = document.createElement('canvas');
            c.width = src.width + p * 2;
            c.height = src.height + p * 2;
            const cx = c.getContext('2d');
            cx.fillStyle = '#ffffff';
            cx.fillRect(0, 0, c.width, c.height);
            cx.drawImage(src, p, p);
            return c;
        }

        // 灰階強化（不做二值化）：Tesseract 5 的 LSTM 在自然灰階上表現通常優於硬二值化
        function buildGrayEnhanced(sourceCanvas, scale) {
            scale = (typeof scale === 'number') ? scale : 2;
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.min(Math.round(sourceCanvas.width * scale), 2560));
            c.height = Math.max(1, Math.min(Math.round(sourceCanvas.height * scale), 1440));
            const cx = c.getContext('2d');
            cx.imageSmoothingEnabled = true;
            cx.imageSmoothingQuality = 'high';
            cx.drawImage(sourceCanvas, 0, 0, c.width, c.height);
            const img = cx.getImageData(0, 0, c.width, c.height);
            const d = img.data;
            for (let i = 0; i < d.length; i += 4) {
                const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                // 以 128 為中心提升對比 1.6 倍，強化文字邊緣
                const v = Math.max(0, Math.min(255, (g - 128) * 1.6 + 128));
                d[i] = v; d[i + 1] = v; d[i + 2] = v;
            }
            cx.putImageData(img, 0, 0);
            return c;
        }

        // 擷取顯示畫布上「綠色搜尋框（車牌區域）」的截圖，回傳小畫布；無綠框時回傳 null
        function capturePlateRegion() {
            if (!plateRegion || !displayCanvas.width || !displayCanvas.height) return null;
            if (displayCanvas.classList.contains('hidden')) return null;
            const sx = Math.max(0, Math.round(plateRegion.x));
            const sy = Math.max(0, Math.round(plateRegion.y));
            const sw = Math.min(displayCanvas.width - sx, Math.round(plateRegion.w));
            const sh = Math.min(displayCanvas.height - sy, Math.round(plateRegion.h));
            if (sw <= 2 || sh <= 2) return null;
            const c = document.createElement('canvas');
            c.width = sw;
            c.height = sh;
            c.getContext('2d').drawImage(displayCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
            return c;
        }

        // 將右下角預覽視窗更新為「串流畫布上綠框（車牌區域）的截圖」；
        // 若尚無綠框（例如未偵測到車牌）則退回顯示前處理後的候選影像。
        function updatePreview(pCanvas) {
            const crop = capturePlateRegion();
            if (!crop && (!pCanvas || !pCanvas.width)) return;
            previewCanvas.width = 256;
            previewCanvas.height = 96;
            previewCtx.fillStyle = '#020617'; // 預覽底色，避免比例不符時出現殘影
            previewCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
            previewCtx.drawImage(crop || pCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
            // 綠框截圖時，於預覽外框描綠色邊，明確標示此為綠框內容
            if (crop) {
                previewCtx.strokeStyle = '#22c55e';
                previewCtx.lineWidth = 2;
                previewCtx.strokeRect(1, 1, previewCanvas.width - 2, previewCanvas.height - 2);
            }
        }

        // 更新「辨識模組」名稱標籤：固定標示在地 AI 車牌模型
        function setEngineModule() {
            if (engineModuleLabel) engineModuleLabel.textContent = '在地 AI 車牌模型';
        }

        // Otsu 自動閥值
        function otsuThreshold(gray) {
            const hist = new Array(256).fill(0);
            for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
            const total = gray.length;
            let sum = 0;
            for (let i = 0; i < 256; i++) sum += i * hist[i];
            let sumB = 0, wB = 0, best = 0, th = 128;
            for (let i = 0; i < 256; i++) {
                wB += hist[i];
                if (!wB) continue;
                const wF = total - wB;
                if (!wF) break;
                sumB += i * hist[i];
                const mB = sumB / wB, mF = (sum - sumB) / wF;
                const between = wB * wF * (mB - mF) * (mB - mF);
                if (between > best) { best = between; th = i; }
            }
            return th;
        }

        // 依比例裁切畫布（含外擴留白）
        function cropCanvas(sourceCanvas, rect, padRatio) {
            const pad = padRatio || 0;
            const x = Math.max(0, Math.floor(rect.x - rect.w * pad));
            const y = Math.max(0, Math.floor(rect.y - rect.h * pad));
            const w = Math.min(sourceCanvas.width - x, Math.ceil(rect.w * (1 + 2 * pad)));
            const h = Math.min(sourceCanvas.height - y, Math.ceil(rect.h * (1 + 2 * pad)));
            const c = document.createElement('canvas');
            c.width = Math.max(1, w);
            c.height = Math.max(1, h);
            c.getContext('2d').drawImage(sourceCanvas, x, y, w, h, 0, 0, c.width, c.height);
            return c;
        }

        /**
         * 7-2. 自動偵測車牌候選區域：Otsu 二值化 + 連通元件 + 長寬比／填滿率篩選。
         * 台灣車牌多為白底黑字，白底連通區塊長寬比約 2~6。回傳原圖座標 {x,y,w,h} 或 null。
         */
        // 綠框要排除的浮水印區（相對畫布比例）：左上角日期時間、左下角 Tapo 標誌
        const WATERMARK_ZONES = [
            { x0: 0, y0: 0, x1: 0.38, y1: 0.14 },   // 左上：日期時間浮水印
            { x0: 0, y0: 0.86, x1: 0.30, y1: 1 }     // 左下：Tapo 浮水印
        ];
        // 以正規化座標（0~1）判斷點是否落在浮水印排除區
        function isPointInWatermarkZone(nx, ny) {
            return WATERMARK_ZONES.some(z => nx >= z.x0 && nx <= z.x1 && ny >= z.y0 && ny <= z.y1);
        }
        // 判斷框（來源畫布像素座標）中心是否落在浮水印排除區
        function isBoxInWatermarkZone(box, srcW, srcH) {
            if (!box || !srcW || !srcH) return false;
            return isPointInWatermarkZone((box.x + box.w / 2) / srcW, (box.y + box.h / 2) / srcH);
        }

        function detectPlateRegion(sourceCanvas) {
            if (!sourceCanvas.width || !sourceCanvas.height) return null;
            const maxW = 480;
            const scale = Math.min(1, maxW / sourceCanvas.width);
            const w = Math.max(1, Math.round(sourceCanvas.width * scale));
            const h = Math.max(1, Math.round(sourceCanvas.height * scale));
            const small = document.createElement('canvas');
            small.width = w; small.height = h;
            const sx = small.getContext('2d');
            sx.drawImage(sourceCanvas, 0, 0, w, h);
            const d = sx.getImageData(0, 0, w, h).data;

            const gray = new Uint8Array(w * h);
            for (let i = 0, p = 0; i < d.length; i += 4, p++) {
                gray[p] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
            }
            const th = otsuThreshold(gray);
            const bin = new Uint8Array(w * h);
            for (let p = 0; p < gray.length; p++) bin[p] = gray[p] >= th ? 1 : 0;

            // 浮水印排除區（依畫布比例）：候選框中心落在這些區域內即略過
            const inWatermark = (cx, cy) => isPointInWatermarkZone(cx / w, cy / h);

            const visited = new Uint8Array(w * h);
            const stack = new Int32Array(w * h);
            let best = null;
            for (let start = 0; start < bin.length; start++) {
                if (!bin[start] || visited[start]) continue;
                let sp = 0;
                stack[sp++] = start;
                visited[start] = 1;
                let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
                while (sp > 0) {
                    const idx = stack[--sp];
                    const x = idx % w, y = (idx - x) / w;
                    count++;
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                    if (x > 0) { const n = idx - 1; if (bin[n] && !visited[n]) { visited[n] = 1; stack[sp++] = n; } }
                    if (x < w - 1) { const n = idx + 1; if (bin[n] && !visited[n]) { visited[n] = 1; stack[sp++] = n; } }
                    if (y > 0) { const n = idx - w; if (bin[n] && !visited[n]) { visited[n] = 1; stack[sp++] = n; } }
                    if (y < h - 1) { const n = idx + w; if (bin[n] && !visited[n]) { visited[n] = 1; stack[sp++] = n; } }
                }
                const bw = maxX - minX + 1, bh = maxY - minY + 1;
                const boxArea = bw * bh;
                // 候選框中心落在浮水印排除區者直接略過
                if (inWatermark((minX + maxX) / 2, (minY + maxY) / 2)) continue;
                if (count < 25 || bw < 10 || bh < 5) continue;
                if (boxArea > w * h * 0.35) continue;
                const aspect = bw / bh;
                if (aspect < 1.6 || aspect > 8.5) continue;
                const fill = count / boxArea;
                if (fill < 0.28) continue;
                // 越接近台灣車牌長寬比 3.3 且面積越大者越優先
                const score = boxArea * (1 - Math.min(0.9, Math.abs(aspect - 3.3) / 6));
                if (!best || score > best.score) best = { x: minX, y: minY, w: bw, h: bh, score: score };
            }
            if (!best) return null;
            const inv = 1 / scale;
            return { x: best.x * inv, y: best.y * inv, w: best.w * inv, h: best.h * inv };
        }

        /**
         * 7-3. 調整二值化閥值：更新顯示值，並即時重繪預覽
         */
        function onThresholdChange(value) {
            let v = parseInt(value, 10);
            if (!(v >= 0 && v <= 255)) v = 120;
            threshold = v;
            const tv = document.getElementById('thresholdValue');
            if (tv) tv.textContent = String(v);
            const badge = document.getElementById('thresholdBadge');
            if (badge) badge.textContent = '閥值: ' + v;
            if (displayCanvas.width && displayCanvas.height) {
                const built = buildPlateCandidates(displayCanvas);
                updatePreview(built.candidates[0].canvas);
                setEngineModule();
                drawPlateOverlay();
            }
        }

        /**
         * 8. 台灣車牌格式提取與智慧字元校正
         */
        function fixLetters(str) {
            return str.replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B').replace(/5/g, 'S');
        }
        function fixDigits(str) {
            return str.replace(/O/g, '0').replace(/I/g, '1').replace(/B/g, '8').replace(/S/g, '5')
                .replace(/Z/g, '2').replace(/T/g, '7').replace(/G/g, '6').replace(/D/g, '0')
                .replace(/Q/g, '0').replace(/L/g, '1');
        }

        // 尾位「字母→數字」視覺近似對照（僅用於「4數字+1英文字+1數字」格式的尾位判斷）。
        // 未列入者（如 B、S）視為真正的英文字母，避免誤改「1234-AB」這類車牌。
        var TRAILING_LETTER_TO_DIGIT = { 'T': '7', 'O': '0', 'I': '1', 'L': '1', 'Z': '2', 'G': '6', 'Q': '0', 'D': '0' };

        function extractTaiwanPlate(rawText) {
            const cleaned = rawText.toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (cleaned.length < 5) return null;

            // 新式 7 碼：ABC1234（3英文字 + 4數字）
            const match7 = cleaned.match(/([A-Z0-9]{3})([A-Z0-9]{4})/);
            if (match7) {
                const p1 = fixLetters(match7[1]);
                const p2 = fixDigits(match7[2]);
                if (/^[A-Z]{3}$/.test(p1) && /^\d{4}$/.test(p2)) {
                    return `${p1}-${p2}`;
                }
            }

            // 舊式 6 碼：AB1234（2英文字 + 4數字）
            const match6A = cleaned.match(/([A-Z0-9]{2})([A-Z0-9]{4})/);
            if (match6A) {
                const p1 = fixLetters(match6A[1]);
                const p2 = fixDigits(match6A[2]);
                if (/^[A-Z]{2}$/.test(p1) && /^\d{4}$/.test(p2)) {
                    return `${p1}-${p2}`;
                }
            }

            // 6 碼混合：1234A1（4數字 + 1英文字 + 1數字，如 1051-K7）
            // 尾位若為數字近似字母（如 T→7）則判為數字；否則交給下方「2英文字」格式處理
            const match6C = cleaned.match(/([A-Z0-9]{4})([A-Z0-9])([A-Z0-9])/);
            if (match6C) {
                const p1 = fixDigits(match6C[1]);
                const mid = fixLetters(match6C[2]);
                const lastOrig = match6C[3];
                let last = null;
                if (/^\d$/.test(lastOrig)) {
                    last = lastOrig;
                } else if (TRAILING_LETTER_TO_DIGIT[lastOrig]) {
                    last = TRAILING_LETTER_TO_DIGIT[lastOrig];
                }
                if (/^\d{4}$/.test(p1) && /^[A-Z]$/.test(mid) && last !== null && /^\d$/.test(last)) {
                    return `${p1}-${mid}${last}`;
                }
            }

            // 6 碼：1234AB（4數字 + 2英文字）
            const match6B = cleaned.match(/([A-Z0-9]{4})([A-Z0-9]{2})/);
            if (match6B) {
                const p1 = fixDigits(match6B[1]);
                const p2 = fixLetters(match6B[2]);
                if (/^\d{4}$/.test(p1) && /^[A-Z]{2}$/.test(p2)) {
                    return `${p1}-${p2}`;
                }
            }

            return null;
        }

        /* ------------------------------------------------------------------
         * 8-2. 學習式校正（全部僅在地端執行，資料不出本機）
         *   A. 車牌字典＋模糊比對：以編輯距離吸附已知車牌
         *   B. 修正回饋學習：人工修正累積字元混淆表，回頭套用於後續辨識
         *   C. 多幀投票：同一車牌連續多幀取多數結果，穩定輸出
         *   D. 訓練樣本收集：保存前處理影像＋標籤，供日後離線微調
         * ------------------------------------------------------------------ */
        const STORAGE_PLATE_DICT = 'csp_plate_dictionary';     // 車牌字典儲存鍵（實際鍵名會再加社區後綴，各社區獨立）
        const STORAGE_PLATE_CONFUSION = 'csp_plate_confusion'; // 字元混淆表儲存鍵（實際鍵名會再加社區後綴，各社區獨立）
        const VOTE_WINDOW_MS = 6000;        // 多幀投票時間窗（毫秒）
        const VOTE_MIN_COUNT = 2;           // 多幀投票最少票數才採用
        const CONFUSION_MIN_COUNT = 2;      // 混淆規則最少出現次數才套用

        /**
         * 8-2-1. 載入本機學習資料（車牌字典與字元混淆表）
         */
        function loadLearningData() {
            try {
                const d = JSON.parse(localStorage.getItem(scopeKey(STORAGE_PLATE_DICT)) || '[]');
                plateDictionary = Array.isArray(d) ? d.filter(x => typeof x === 'string') : [];
            } catch (_e) { plateDictionary = []; }
            try {
                const c = JSON.parse(localStorage.getItem(scopeKey(STORAGE_PLATE_CONFUSION)) || '{}');
                confusionTable = (c && typeof c === 'object') ? c : {};
            } catch (_e) { confusionTable = {}; }
            updateLearningStats();
        }
        function savePlateDictionary() {
            try { localStorage.setItem(scopeKey(STORAGE_PLATE_DICT), JSON.stringify(plateDictionary)); } catch (_e) {}
        }
        function saveConfusionTable() {
            try { localStorage.setItem(scopeKey(STORAGE_PLATE_CONFUSION), JSON.stringify(confusionTable)); } catch (_e) {}
        }

        /**
         * 8-2-2. 標準 Levenshtein 編輯距離（僅比較字母與數字，忽略連字號）
         */
        function levenshtein(a, b) {
            const s = String(a || '').replace(/[^A-Z0-9]/g, '');
            const t = String(b || '').replace(/[^A-Z0-9]/g, '');
            const m = s.length, n = t.length;
            if (!m) return n;
            if (!n) return m;
            let prev = new Array(n + 1);
            let curr = new Array(n + 1);
            for (let j = 0; j <= n; j++) prev[j] = j;
            for (let i = 1; i <= m; i++) {
                curr[0] = i;
                for (let j = 1; j <= n; j++) {
                    const cost = s[i - 1] === t[j - 1] ? 0 : 1;
                    curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
                }
                const tmp = prev; prev = curr; curr = tmp;
            }
            return prev[n];
        }

        /**
         * 8-2-3. 是否為合法車牌顯示格式（含連字號）
         */
        function isValidPlateFormat(p) {
            return /^[A-Z0-9]{2,4}-[A-Z0-9]{2,4}$/.test(String(p || ''));
        }

        /**
         * 8-2-4. 套用字元混淆表：僅在規則次數達門檻、且修正後仍為合法車牌格式時才替換。
         */
        function applyConfusionCorrection(plate) {
            if (!plate || !confusionTable) return plate;
            const chars = plate.split('');
            let changed = false;
            for (let i = 0; i < chars.length; i++) {
                const m = confusionTable[chars[i]];
                if (!m) continue;
                let bestChar = null, bestCount = 0;
                for (const k in m) { if (m[k] > bestCount) { bestCount = m[k]; bestChar = k; } }
                if (bestChar && bestCount >= CONFUSION_MIN_COUNT) { chars[i] = bestChar; changed = true; }
            }
            if (!changed) return plate;
            const candidate = chars.join('');
            return isValidPlateFormat(candidate) ? candidate : plate;
        }

        /**
         * 8-2-5. 車牌字典模糊比對：僅在編輯距離 ≤ 1 時才吸附，避免誤判。
         */
        function snapToDictionary(plate) {
            if (!plate || !plateDictionary.length) return plate;
            let best = null, bestDist = Infinity;
            for (const d of plateDictionary) {
                if (d === plate) return plate;
                const dist = levenshtein(plate, d);
                if (dist < bestDist) { bestDist = dist; best = d; }
            }
            return (best && bestDist <= 1) ? best : plate;
        }

        /**
         * 8-2-6. 綜合學習式校正：先套用混淆表，再吸附車牌字典。
         */
        function applyLearningCorrections(plate) {
            if (!plate) return plate;
            let p = applyConfusionCorrection(plate);
            p = snapToDictionary(p);
            return p;
        }

        /**
         * 8-2-7. 多幀投票：以近期編輯距離 ≤ 1 的車牌為同一群，取群內出現次數最多者。
         */
        function votePlate(candidate) {
            if (!candidate) return { plate: null, votes: 0 };
            const now = Date.now();
            frameVoteBuffer = frameVoteBuffer.filter(v => now - v.time <= VOTE_WINDOW_MS);
            frameVoteBuffer.push({ plate: candidate, time: now });
            const tally = {};
            for (const v of frameVoteBuffer) {
                if (levenshtein(v.plate, candidate) <= 1) tally[v.plate] = (tally[v.plate] || 0) + 1;
            }
            let bestPlate = candidate, bestCount = 0;
            for (const p in tally) { if (tally[p] > bestCount) { bestCount = tally[p]; bestPlate = p; } }
            return { plate: bestPlate, votes: bestCount };
        }

        /**
         * 8-2-8. 人工修正回饋學習：更新車牌字典並累積字元混淆表。
         */
        function learnFromCorrection(wrongPlate, correctPlate) {
            if (!correctPlate) return;
            if (!plateDictionary.includes(correctPlate)) {
                plateDictionary.push(correctPlate);
                savePlateDictionary();
            }
            const a = String(wrongPlate || '').replace(/[^A-Z0-9]/g, '');
            const b = String(correctPlate).replace(/[^A-Z0-9]/g, '');
            if (a.length === b.length && a.length > 0) {
                for (let i = 0; i < a.length; i++) {
                    if (a[i] !== b[i]) {
                        if (!confusionTable[a[i]]) confusionTable[a[i]] = {};
                        confusionTable[a[i]][b[i]] = (confusionTable[a[i]][b[i]] || 0) + 1;
                    }
                }
                saveConfusionTable();
            }
        }

        /* ---- 8-2-9. 訓練樣本收集（IndexedDB，影像不出本機） ---- */
        const SAMPLE_DB_NAME = 'csp_lpr_samples';
        const SAMPLE_STORE = 'samples';

        function openSampleDB() {
            return new Promise((resolve, reject) => {
                if (!('indexedDB' in window)) { reject(new Error('瀏覽器不支援 IndexedDB')); return; }
                const req = indexedDB.open(SAMPLE_DB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(SAMPLE_STORE)) {
                        db.createObjectStore(SAMPLE_STORE, { keyPath: 'id', autoIncrement: true });
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }

        // 收集一筆訓練樣本：影像（dataURL）＋標籤
        async function storeSample(imageDataUrl, label) {
            try {
                if (!imageDataUrl || !label) return;
                const db = await openSampleDB();
                await new Promise((resolve, reject) => {
                    const tx = db.transaction(SAMPLE_STORE, 'readwrite');
                    tx.objectStore(SAMPLE_STORE).add({ label: label, image: imageDataUrl, time: Date.now() });
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error);
                });
                db.close();
                updateLearningStats();
            } catch (_e) { /* 樣本收集失敗不影響辨識流程 */ }
        }

        function countSamples() {
            return new Promise((resolve) => {
                openSampleDB().then((db) => {
                    const tx = db.transaction(SAMPLE_STORE, 'readonly');
                    const req = tx.objectStore(SAMPLE_STORE).count();
                    req.onsuccess = () => { resolve(req.result || 0); db.close(); };
                    req.onerror = () => { resolve(0); db.close(); };
                }).catch(() => resolve(0));
            });
        }

        function readAllSamples() {
            return new Promise((resolve) => {
                openSampleDB().then((db) => {
                    const tx = db.transaction(SAMPLE_STORE, 'readonly');
                    const req = tx.objectStore(SAMPLE_STORE).getAll();
                    req.onsuccess = () => { resolve(req.result || []); db.close(); };
                    req.onerror = () => { resolve([]); db.close(); };
                }).catch(() => resolve([]));
            });
        }

        // 通用 JSON 下載
        function downloadJSON(obj, filename) {
            const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            a.click();
            URL.revokeObjectURL(url);
        }

        async function exportSamples() {
            const samples = await readAllSamples();
            if (!samples.length) { showToast('目前沒有訓練樣本', 'error'); return; }
            downloadJSON({ generatedAt: new Date().toISOString(), count: samples.length, samples: samples },
                `ALPR_訓練樣本_${new Date().toISOString().slice(0, 10)}.json`);
            showToast(`已匯出 ${samples.length} 筆訓練樣本`, 'success');
        }

        async function exportLearningData() {
            const samples = await readAllSamples();
            downloadJSON({
                generatedAt: new Date().toISOString(),
                plateDictionary: plateDictionary,
                confusionTable: confusionTable,
                samples: samples
            }, `ALPR_學習資料_${new Date().toISOString().slice(0, 10)}.json`);
            showToast('已匯出學習資料', 'success');
        }

        async function clearLearningData() {
            plateDictionary = [];
            confusionTable = {};
            frameVoteBuffer = [];
            savePlateDictionary();
            saveConfusionTable();
            try {
                const db = await openSampleDB();
                await new Promise((resolve) => {
                    const tx = db.transaction(SAMPLE_STORE, 'readwrite');
                    tx.objectStore(SAMPLE_STORE).clear();
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                });
                db.close();
            } catch (_e) {}
            const ta = document.getElementById('dictTextarea');
            if (ta) ta.value = '';
            updateLearningStats();
            showToast('已清空學習資料', 'success');
        }

        /**
         * 8-2-10. 更新學習統計數字
         */
        function countConfusionRules() {
            let n = 0;
            for (const k in confusionTable) n += Object.keys(confusionTable[k] || {}).length;
            return n;
        }
        function updateLearningStats() {
            const sd = document.getElementById('statDict');
            const sc = document.getElementById('statConfusion');
            const ss = document.getElementById('statSamples');
            if (sd) sd.textContent = plateDictionary.length;
            if (sc) sc.textContent = countConfusionRules();
            if (ss) countSamples().then(n => { ss.textContent = n; });
        }

        /**
         * 8-2-11. 學習管理面板開關
         */
        function openLearningPanel() {
            const modal = document.getElementById('learningModal');
            if (!modal) return;
            const ta = document.getElementById('dictTextarea');
            if (ta) ta.value = plateDictionary.join('\n');
            updateLearningStats();
            modal.classList.remove('hidden');
            modal.classList.add('flex');
            refreshIcons();
        }
        function closeLearningPanel() {
            const modal = document.getElementById('learningModal');
            if (!modal) return;
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }
        function saveDictionaryFromTextarea() {
            const ta = document.getElementById('dictTextarea');
            if (!ta) return;
            const list = ta.value.split(/\r?\n/)
                .map(s => s.trim().toUpperCase().replace(/[^A-Z0-9-]/g, ''))
                .filter(Boolean);
            plateDictionary = Array.from(new Set(list));
            savePlateDictionary();
            updateLearningStats();
            showToast(`已儲存車牌字典（${plateDictionary.length} 筆）`, 'success');
        }

        /**
         * 9. 更新畫面上的辨識結果區塊
         */
        function updateResultUI(plate, confidence, rawText) {
            currentPlateDisplay.textContent = plate || '--- ----';
            const safeConf = Math.max(0, Math.min(100, confidence || 0));
            confidenceBar.style.width = `${safeConf}%`;
            confidenceText.textContent = `${safeConf}%`;

            if (safeConf >= 75) {
                confidenceBar.className = 'h-full bg-emerald-500 transition-all duration-500';
                confidenceText.className = 'text-sm font-semibold text-emerald-400';
            } else if (safeConf >= 45) {
                confidenceBar.className = 'h-full bg-amber-500 transition-all duration-500';
                confidenceText.className = 'text-sm font-semibold text-amber-400';
            } else {
                confidenceBar.className = 'h-full bg-rose-500 transition-all duration-500';
                confidenceText.className = 'text-sm font-semibold text-rose-400';
            }

            rawOcrOutput.textContent = rawText ? `原始辨識: ${rawText.replace(/\s+/g, ' ')}` : '無文字內容';
        }

        /**
         * 10. 新增一筆歷史辨識紀錄（改為寫入資料後整批重繪，支援後續修正更新）
         */
        function addHistoryRecord(plate, confidence, snapshotUrl, moduleLabel, space, status) {
            const now = new Date();
            const timeStr = now.toLocaleTimeString('zh-TW', { hour12: false });
            historyRecords.unshift({ id: Date.now(), plate, confidence, time: timeStr, snapshotUrl, module: moduleLabel || '', space: space || '', status: status || 'in' });
            renderHistory();
        }

        /**
         * 10-2. 重繪歷史紀錄列表（含每筆的「修正」按鈕，供人工回饋學習）
         */
        function renderHistory() {
            if (!historyList) return;
            if (recordCount) recordCount.textContent = historyRecords.length;
            if (historyRecords.length === 0) {
                historyList.innerHTML = `
                    <div id="emptyHistory" class="h-full flex flex-col items-center justify-center text-center p-6 text-slate-500">
                        <i data-lucide="clipboard-list" class="w-10 h-10 mb-2 opacity-30"></i>
                        <p class="text-sm">等待自動偵測車牌...</p>
                    </div>
                `;
                refreshIcons();
                return;
            }
            historyList.innerHTML = historyRecords.map(r => {
                // 縮圖一律使用 <img> 顯示該筆辨識當下的畫面截圖
                const thumb = `<img src="${r.snapshotUrl}" alt="${r.plate}" class="w-16 h-11 object-cover rounded-lg border border-slate-700 bg-slate-900 shrink-0">`;
                return `
                    <div class="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5 flex items-center space-x-3 hover:border-cyan-500/40 transition-colors">
                        ${thumb}
                        <div class="flex-1 min-w-0">
                            <div class="font-mono font-bold text-sm text-white tracking-wider">${r.plate}</div>
                            <div class="flex items-center space-x-2 text-[10px] text-slate-400 mt-0.5">
                                <span>${r.time}</span>
                                <span>•</span>
                                <span class="text-emerald-400">${r.confidence}%</span>
                            </div>
                            <div class="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]">
                                <span class="px-1.5 py-0.5 rounded border ${r.status === 'out' ? 'bg-rose-500/10 border-rose-500/30 text-rose-300' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'}">${r.status === 'out' ? '離場' : '進場'}</span>
                                <span class="px-1.5 py-0.5 rounded border border-slate-700 bg-slate-800/60 text-slate-300">車位 ${r.space ? escHtml(r.space) : '未設定'}</span>
                            </div>
                            <div class="mt-1 inline-flex items-center rounded bg-cyan-500/10 border border-cyan-500/30 px-1.5 py-0.5 text-[9px] text-cyan-300 font-mono max-w-full truncate" title="${r.module || ''}">
                                <i data-lucide="cpu" class="w-2.5 h-2.5 mr-1 shrink-0"></i>
                                <span class="truncate">${r.module || '--'}</span>
                            </div>
                        </div>
                        <button onclick="__NV.promptCorrection(${r.id})" title="修正車牌號碼（用於學習）" class="p-1.5 text-slate-500 hover:text-cyan-400 hover:bg-slate-800 rounded-lg transition-colors shrink-0">
                            <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                        </button>
                    </div>
                `;
            }).join('');
            refreshIcons();
        }

        /**
         * 10-3. 人工修正某筆紀錄：開啟頁面內建修正對話框
         *   不使用 window.prompt（內嵌瀏覽器常停用而按下無反應）
         */
        let correctionTargetId = null;

        function promptCorrection(id) {
            const rec = historyRecords.find(r => r.id === id);
            if (!rec) return;
            correctionTargetId = id;
            const modal = document.getElementById('correctionModal');
            const orig = document.getElementById('correctionOriginal');
            const input = document.getElementById('correctionInput');
            if (orig) orig.textContent = rec.plate;
            if (input) input.value = rec.plate;
            if (modal) { modal.classList.remove('hidden'); modal.classList.add('flex'); }
            refreshIcons();
            if (input) setTimeout(() => { input.focus(); input.select(); }, 50);
        }

        function closeCorrectionModal() {
            correctionTargetId = null;
            const modal = document.getElementById('correctionModal');
            if (modal) { modal.classList.add('hidden'); modal.classList.remove('flex'); }
        }

        /**
         * 10-4. 確認修正：更新顯示、累積混淆表/字典，並保存修正樣本
         */
        function confirmCorrection() {
            const rec = historyRecords.find(r => r.id === correctionTargetId);
            const input = document.getElementById('correctionInput');
            const raw = input ? input.value : '';
            const wrongPlate = rec ? rec.plate : '';
            closeCorrectionModal();
            if (!rec) return;
            const corrected = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
            if (!corrected || corrected === wrongPlate) return;
            rec.plate = corrected;
            renderHistory();
            learnFromCorrection(wrongPlate, corrected);
            // 以修正後的標籤保存訓練樣本（使用該筆快照影像）
            if (rec.snapshotUrl) storeSample(rec.snapshotUrl, corrected);
            updateLearningStats();
            showToast(`已學習修正：${wrongPlate} → ${corrected}`, 'success');
        }

        /**
         * 11. 清空紀錄與匯出 CSV
         */
        function clearHistory() {
            historyRecords = [];
            renderHistory();
            showToast('已清空所有辨識紀錄');
        }

        function exportCSV() {
            if (historyRecords.length === 0) {
                showToast('目前沒有可匯出的紀錄', 'error');
                return;
            }
            const header = '\uFEFF時間,車牌號碼,信心度(%),車輛狀態,車輛車位\n';
            const rows = historyRecords.map(r => `${r.time},${r.plate},${r.confidence},${r.status === 'out' ? '離場' : '進場'},${r.space || ''}`).join('\n');
            const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `ALPR_紀錄_${new Date().toISOString().slice(0, 10)}.csv`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('已匯出 CSV 報表', 'success');
        }

        /* ------------------------------------------------------------------
         * 11-1. 在地 AI 車牌辨識服務（自架、不上雲；選填）
         *   於「選擇來源」填入服務位址後，辨識優先交由該服務（fast-plate-ocr
         *   車牌專用模型，字元與數字順序天生正確）；服務未設定／逾時／無有效
         *   結果時，自動回退瀏覽器內建的 Tesseract OCR。
         *   位址與「車道辨識」模組共用同一 localStorage 鍵，設定一次即可通用。
         * ------------------------------------------------------------------ */
        // 與車道辨識共用：lpr_service_url_{communityId}
        function lprServiceKey() { return 'lpr_service_url_' + (readActiveCommunityId() || 'default'); }

        // 取得正規化後的服務位址（未設定時回傳空字串）
        function getLprServiceUrl() {
            let u = String(lprServiceUrl || '').trim();
            if (!u) return '';
            u = u.replace(/\/+$/, '');
            if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
            return u;
        }

        // 更新頁首 AI 狀態徽章：off=隱藏、idle=待測、ready=就緒、error=未連線
        function updateAiBadge(state) {
            if (!aiStatusBadge) return;
            if (state === 'off') {
                aiStatusBadge.className = "hidden items-center text-xs px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/20";
                aiStatusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-cyan-400 mr-2"></span>AI 辨識待測';
            } else if (state === 'ready') {
                aiStatusBadge.className = "flex items-center text-xs px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/20";
                aiStatusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-cyan-400 mr-2"></span>AI 辨識就緒';
            } else if (state === 'error') {
                aiStatusBadge.className = "flex items-center text-xs px-3 py-1 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20";
                aiStatusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-rose-400 mr-2"></span>AI 服務未連線';
            } else {
                aiStatusBadge.className = "flex items-center text-xs px-3 py-1 rounded-full bg-slate-800 text-slate-300 border border-slate-700";
                aiStatusBadge.innerHTML = '<span class="w-2 h-2 rounded-full bg-slate-400 mr-2"></span>AI 辨識待測';
            }
        }

        // 載入本機儲存的服務位址並同步輸入框
        function loadLprService() {
            let v = '';
            try { v = localStorage.getItem(lprServiceKey()) || ''; } catch (_e) {}
            lprServiceUrl = v;
            if (lprSvcUrlInput) lprSvcUrlInput.value = v;
            updateAiBadge(v ? 'idle' : 'off');
        }

        // 儲存服務位址（空字串＝停用並改用內建 OCR）
        function saveLprService(raw) {
            const v = String(raw || '').trim();
            lprServiceUrl = v;
            lprSvcCooldownUntil = 0; // 位址變更：清除冷卻，重新嘗試連線
            try { v ? localStorage.setItem(lprServiceKey(), v) : localStorage.removeItem(lprServiceKey()); } catch (_e) {}
            updateAiBadge(v ? 'idle' : 'off');
        }

        /**
         * 11-1-1. 測試在地 AI 服務連線（GET /health）
         */
        async function testLprService() {
            if (lprSvcUrlInput) saveLprService(lprSvcUrlInput.value);
            const url = getLprServiceUrl();
            if (!url) {
                if (lprSvcHint) lprSvcHint.textContent = '未設定在地 AI 服務位址：將使用瀏覽器內建 OCR。';
                updateAiBadge('off');
                return;
            }
            if (lprSvcHint) lprSvcHint.textContent = '正在測試連線：' + url + ' ...';
            try {
                const ctl = new AbortController();
                const timer = setTimeout(() => ctl.abort(), 5000);
                const r = await fetch(url + '/health', { signal: ctl.signal });
                clearTimeout(timer);
                if (!r.ok) throw new Error('HTTP ' + r.status);
                const j = await r.json();
                if (j && j.ready) {
                    lprSvcCooldownUntil = 0;
                    updateAiBadge('ready');
                    if (lprSvcHint) lprSvcHint.textContent = '連線成功，AI 模型已就緒（' + (j.model || '') + '）。辨識將優先交由在地 AI 服務。';
                    showToast('在地 AI 辨識服務已就緒', 'success');
                } else {
                    updateAiBadge('error');
                    if (lprSvcHint) lprSvcHint.textContent = '已連線服務，但 AI 模型尚未就緒，請稍候再試。';
                    showToast('AI 模型尚未就緒，請稍候再試', 'error');
                }
            } catch (_e) {
                lprSvcCooldownUntil = Date.now() + LPR_SERVICE_COOLDOWN_MS;
                updateAiBadge('error');
                if (lprSvcHint) lprSvcHint.textContent = '無法連線在地 AI 服務。請確認已於 tools\\lpr-service 執行 start-lpr.bat，且位址正確。';
                showToast('無法連線在地 AI 服務', 'error');
            }
        }

        /**
         * 11-1-2. 呼叫在地 AI 服務辨識單張影像（POST /recognize）。
         *   成功時回傳 { plate, confidence, rawText }（車牌已校正為台灣顯示格式）；
         *   服務未設定、逾時、回應異常或結果不符台灣格式時回傳 null，交由呼叫端回退 Tesseract。
         */
        async function recognizeViaLprService(dataUrl) {
            const base = getLprServiceUrl();
            if (!base) return null;
            // 先前連線失敗且仍在冷卻期內：不重試，直接回退內建 OCR
            if (Date.now() < lprSvcCooldownUntil) return null;
            const ctl = new AbortController();
            const timer = setTimeout(() => ctl.abort(), LPR_SERVICE_TIMEOUT_MS);
            let resp = null;
            try {
                resp = await fetch(base + '/recognize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ image: dataUrl }),
                    signal: ctl.signal
                });
            } catch (_e) {
                lprSvcCooldownUntil = Date.now() + LPR_SERVICE_COOLDOWN_MS; // 連線失敗：進入冷卻
                updateAiBadge('error');
                return null;
            } finally {
                clearTimeout(timer);
            }
            if (!resp || !resp.ok) {
                lprSvcCooldownUntil = Date.now() + LPR_SERVICE_COOLDOWN_MS; // 回應異常：進入冷卻
                updateAiBadge('error');
                return null;
            }
            lprSvcCooldownUntil = 0; // 連線成功：解除冷卻
            updateAiBadge('ready');
            let data = null;
            try { data = await resp.json(); } catch (_e) { return null; }
            if (!data || !data.ok) return null;
            // 收集服務回傳的候選文字，僅採納可解析為台灣車牌格式者
            const raws = [];
            if (data.text) raws.push(String(data.text));
            (Array.isArray(data.plates) ? data.plates : []).forEach(p => { if (p && p.text) raws.push(String(p.text)); });
            for (const r of raws) {
                const plate = extractTaiwanPlate(r); // 兼具格式化（補連字號）與台灣格式驗證
                if (plate) return { plate: plate, confidence: Math.round(data.confidence || 0), rawText: r };
            }
            return null;
        }

        /**
         * 11-2. 以指定分頁模式辨識單張影像（必要時才重設 Tesseract 參數）
         */
        async function recognizeCanvas(canvas, psm) {
            const mode = psm || '6';
            if (mode !== currentPsm) {
                try {
                    await tesseractWorker.setParameters({
                        tessedit_pageseg_mode: String(mode),
                        user_defined_dpi: '300'
                    });
                    currentPsm = mode;
                } catch (_e) { /* 參數設定失敗時沿用原設定 */ }
            }
            // 請求 blocks 輸出以取得文字座標（供綠框定位）；若該版本不支援則退回僅取文字
            let res;
            try {
                res = await tesseractWorker.recognize(canvas, {}, { blocks: true, text: true });
            } catch (_e) {
                res = await tesseractWorker.recognize(canvas);
            }
            return res.data || {};
        }

        /**
         * 11-2-2. 從辨識結果取出所有字詞與其邊界框。
         *   Tesseract.js v5 的文字樹位於 data.blocks[].paragraphs[].lines[].words[]，
         *   部分版本另提供攤平的 data.words，兩者皆相容處理。
         */
        function extractWords(data) {
            if (!data) return [];
            if (Array.isArray(data.words) && data.words.length) return data.words;
            const out = [];
            const blocks = data.blocks || [];
            for (const b of blocks) {
                for (const par of ((b && b.paragraphs) || [])) {
                    for (const ln of ((par && par.lines) || [])) {
                        for (const w of ((ln && ln.words) || [])) {
                            if (w && w.bbox) out.push(w);
                        }
                    }
                }
            }
            return out;
        }

        /**
         * 11-2-3. 由 OCR 字詞邊界框推算車牌在來源畫布上的座標，供綠色框選使用。
         *   以「字詞文字是否為車牌字串的一部分」篩選，避免框到其他文字。
         */
        function plateBoxFromWords(best, plateStr) {
            if (!best || typeof best.ocrToSource !== 'function') return null;
            const words = best.words || [];
            if (!words.length) return null;
            const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const target = norm(plateStr);
            if (!target) return null;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, hit = false;
            let fallback = null;
            for (const w of words) {
                const bb = w && w.bbox;
                if (!bb || typeof bb.x0 !== 'number') continue;
                const wt = norm(w.text);
                const isPart = wt.length >= 2 ? (target.includes(wt) || wt.includes(target)) : false;
                if (isPart) {
                    hit = true;
                    if (bb.x0 < minX) minX = bb.x0;
                    if (bb.y0 < minY) minY = bb.y0;
                    if (bb.x1 > maxX) maxX = bb.x1;
                    if (bb.y1 > maxY) maxY = bb.y1;
                }
                const sc = wt.length * 100 + (w.confidence || 0);
                if (!fallback || sc > fallback.sc) fallback = { sc: sc, bb: bb };
            }
            let box = null;
            if (hit && maxX > minX && maxY > minY) box = { x0: minX, y0: minY, x1: maxX, y1: maxY };
            else if (fallback && target.length >= 4) box = { x0: fallback.bb.x0, y0: fallback.bb.y0, x1: fallback.bb.x1, y1: fallback.bb.y1 };
            if (!box) return null;
            const p0 = best.ocrToSource(box.x0, box.y0);
            const p1 = best.ocrToSource(box.x1, box.y1);
            const x = Math.min(p0.x, p1.x), y = Math.min(p0.y, p1.y);
            const w = Math.abs(p1.x - p0.x), h = Math.abs(p1.y - p0.y);
            if (!(w > 2 && h > 2)) return null;
            // 稍微外擴，讓綠框能完整包住車牌
            const padX = w * 0.10, padY = h * 0.30;
            return { x: x - padX, y: y - padY, w: w + padX * 2, h: h + padY * 2 };
        }

        /**
         * 11-3. 逐一辨識候選前處理影像，挑出最佳台灣車牌結果。
         * 評分：符合台灣車牌格式者優先，其次比信心度。
         * 一旦找到格式正確且信心度足夠（≥70）的結果即提前結束，兼顧準確度與效能。
         */
        async function recognizePlateFromCandidates(candidates) {
            let best = null;
            for (let i = 0; i < candidates.length; i++) {
                const cand = candidates[i];
                if (!cand || !cand.canvas) continue;
                let data;
                try {
                    data = await recognizeCanvas(cand.canvas, cand.psm);
                } catch (_e) {
                    continue;
                }
                const rawText = (data.text || '').trim();
                if (!rawText) continue;
                const conf = Math.round(data.confidence || 0);
                const plate = extractTaiwanPlate(rawText);
                const score = (plate ? 1000 : 0) + conf;
                if (!best || score > best.score) {
                    best = {
                        plate, confidence: conf, rawText, canvas: cand.canvas, score, label: cand.label,
                        words: extractWords(data),        // OCR 字詞邊界框（供綠框定位）
                        ocrToSource: cand.ocrToSource     // 候選影像座標 → 來源畫布座標的映射
                    };
                }
                if (plate && conf >= 70) break;
            }
            return best;
        }

        /**
         * 11-4. 建立前處理候選影像：固定標示為「車牌裁切·正色·閥值N」。
         *   主候選：車牌區域裁切 → 正色二值化 → 白色留白（PSM 7 單行）。
         *   備援：同一車牌區域改用灰階強化（Tesseract LSTM 對灰階通常優於硬二值化）。
         *   兩者共用同一模組名稱，使預覽與標籤維持固定、不輪換。
         */
        function buildPlateCandidates(sourceCanvas) {
            const t = Math.max(0, Math.min(255, Math.round(threshold)));
            const label = '車牌裁切·正色·閥值' + t;
            const region = detectPlateRegion(sourceCanvas);
            plateRegion = region; // 記錄偵測到的車牌區域，供綠色框選覆蓋層使用
            const candidates = [];

            // 建立候選並附上「候選影像座標 → 來源畫布座標」的映射函式。
            // base 為前處理前的來源裁切畫布，offX/offY 為 base 對應原圖左上角位移；
            // preCanvas 為前處理結果，padCanvas 會在其四周加上等寬白邊 p。
            const makeCand = (base, offX, offY, preCanvas, psm) => {
                const ocrCanvas = padCanvas(preCanvas, 0.15);
                const p = Math.max(0, (ocrCanvas.width - preCanvas.width) / 2);
                const kx = preCanvas.width / base.width;
                const ky = preCanvas.height / base.height;
                const ocrToSource = (ox, oy) => ({
                    x: offX + (ox - p) / kx,
                    y: offY + (oy - p) / ky
                });
                return { canvas: ocrCanvas, psm: psm, label: label, ocrToSource: ocrToSource };
            };

            if (region) {
                // 外擴 15% 留白，避免切掉車牌邊框或邊緣字元；放大 3 倍提升小字清晰度
                const plateCrop = cropCanvas(sourceCanvas, region, 0.15);
                const cropPad = 0.15;
                const offX = Math.max(0, Math.floor(region.x - region.w * cropPad));
                const offY = Math.max(0, Math.floor(region.y - region.h * cropPad));
                candidates.push(makeCand(plateCrop, offX, offY, buildPreprocessed(plateCrop, t, 3, false), '7'));
                candidates.push(makeCand(plateCrop, offX, offY, buildGrayEnhanced(plateCrop, 3), '7'));
            } else {
                candidates.push(makeCand(sourceCanvas, 0, 0, buildPreprocessed(sourceCanvas, t, 2, false), '6'));
            }
            return { candidates: candidates, region: region };
        }

        /**
         * 12. 核心辨識流程
         */
        async function processCurrentFrame(isAuto = false) {
            // 已設定在地 AI 服務時，即使 Tesseract 尚未就緒仍可辨識；否則須等 Tesseract 載入完成
            if (isProcessing) return;
            if (!getLprServiceUrl() && !tesseractWorker) return;

            if (currentMode === 'camera' || currentMode === 'rtsp-hls') {
                if (!videoFeed.videoWidth) return;
                drawToCanvas(videoFeed);
            } else if (currentMode === 'rtsp-snap') {
                if (!rtspImage) return;
                drawToCanvas(rtspImage);
            } else if (loadedImage) {
                drawToCanvas(loadedImage);
            } else {
                return;
            }

            isProcessing = true;
            scanOverlay.classList.remove('hidden');
            progressText.textContent = '影像增強與辨識中...';

            try {
                // 1) 建立車牌候選區域與多樣化前處理影像
                const built = buildPlateCandidates(displayCanvas);
                drawPlateOverlay(); // 立即以綠框標示偵測到的車牌區域

                // 未偵測到車牌區域時，不進行任何辨識（AI／OCR 皆不呼叫）：
                // 避免把背景文字、浮水印或畫面雜訊誤判為車牌，也因此不會產生辨識紀錄。
                if (!built.region) {
                    progressText.textContent = '未偵測到車牌';
                    updateResultUI('未偵測到', 0, '');
                    return;
                }

                // 2) 優先使用在地 AI 車牌辨識服務（fast-plate-ocr 車牌專用模型，字元與數字順序較準）
                let best = null;
                let usedAI = false;
                if (getLprServiceUrl()) {
                    // 送出「整張顯示畫面」給在地 AI 服務：服務內建自動多區域裁切＋多前處理變體，
                    // 會自行找出車牌所在區域。先前改送前端綠框裁切時，因綠框（幾何偵測）在複雜
                    // 場景常框錯而裁到背景，導致辨識失敗、再回退 Tesseract 讀錯；改送整張可避免。
                    const aiCrop = capturePlateRegion(); // 綠框（車牌區域）截圖；僅用於右下角預覽顯示
                    let aiImage = '';
                    try { aiImage = displayCanvas.toDataURL('image/jpeg', 0.9); } catch (_e) { aiImage = ''; }
                    if (aiImage) {
                        const ai = await recognizeViaLprService(aiImage);
                        if (ai && ai.plate) {
                            best = {
                                plate: ai.plate,
                                confidence: ai.confidence,
                                rawText: ai.rawText,
                                canvas: null,          // AI 結果無前處理畫布，預覽改用綠框截圖
                                words: [],
                                ocrToSource: null,
                                label: '在地 AI 車牌模型',
                                pipeline: 'lpr-service'
                            };
                            usedAI = true;
                            if (aiCrop) updatePreview(aiCrop); // 右下角預覽顯示綠框（車牌區域）縮圖；實際送入 AI 的是整張畫面
                        }
                    }
                }

                // 3) 在地 AI 服務未設定／逾時／無有效結果時，回退 Tesseract OCR
                if (!best && tesseractWorker) {
                    best = await recognizePlateFromCandidates(built.candidates);
                }

                const rawText = best ? best.rawText : '';
                const confidence = best ? best.confidence : 0;

                // 學習式校正（字元混淆表＋車牌字典吸附）：僅套用於內建 OCR（Tesseract）結果。
                // 在地 AI 車牌模型（fast-plate-ocr）已針對車牌訓練、輸出穩定；若再套用以修正
                // Tesseract 錯誤為目的的字元混淆表，反而可能把模型正確的數字改壞
                // （例如 WBJ5678 被誤改為 WBJ5605）。故 AI 高信心結果直接採用，不做混淆修正。
                let matchedPlate = best ? best.plate : null;
                if (matchedPlate && !usedAI) {
                    matchedPlate = applyLearningCorrections(matchedPlate);
                }

                // 多幀投票：同一車牌連續多幀時取多數結果，穩定輸出
                if (matchedPlate) {
                    const vote = votePlate(matchedPlate);
                    if (vote.plate && vote.votes >= VOTE_MIN_COUNT) matchedPlate = vote.plate;
                }

                const finalPlate = matchedPlate || (rawText.replace(/[^A-Z0-9-]/g, '').slice(0, 10) || '未偵測到');

                // 由 OCR 文字座標推算車牌位置，作為綠色框選的優先來源
                if (matchedPlate) {
                    const box = plateBoxFromWords(best, matchedPlate);
                    // 排除左上日期時間、左下 Tapo 浮水印，避免綠框框到浮水印文字
                    if (box && !isBoxInWatermarkZone(box, displayCanvas.width, displayCanvas.height)) {
                        ocrPlateBox = box;
                        ocrPlateBoxTime = Date.now();
                        plateRegion = box;
                        drawPlateOverlay();
                    }
                }

                // 4) 將實際用於辨識的影像顯示於右下角預覽，並固定標示單一辨識模組
                setEngineModule();
                if (!usedAI && best && best.canvas) updatePreview(best.canvas);

                updateResultUI(finalPlate, confidence, rawText);
                // 依辨識到的車牌更新車輛資訊區（自動帶入車位）
                if (matchedPlate) updateVehiclePanel(matchedPlate);

                // 自動記錄條件：有符合台灣車牌格式，且 15 秒內不重複記錄同一車牌
                const now = Date.now();
                const moduleLabel = '在地 AI 車牌模型';
                const isDuplicate = (matchedPlate === lastRecordedPlate && (now - lastRecordedTime) < 15000);

                if (matchedPlate && (!isAuto || !isDuplicate)) {
                    lastRecordedPlate = matchedPlate;
                    lastRecordedTime = now;
                    let snapshotUrl = '';
                    try { snapshotUrl = displayCanvas.toDataURL('image/jpeg', 0.65); } catch (_e) { snapshotUrl = ''; }
                    addHistoryRecord(matchedPlate, confidence, snapshotUrl, moduleLabel, currentVehicleSpace(), currentCamDirection);
                    // 收集訓練樣本：保存實際用於辨識的前處理影像＋標籤，供日後離線微調
                    if (best && best.canvas) {
                        try { storeSample(best.canvas.toDataURL('image/png'), matchedPlate); } catch (_e) {}
                    }
                    showToast(`自動記錄車牌：${matchedPlate}`, 'success');
                    // 白名單車牌：自動開啟對應方向（進場／離場）的柵門
                    openGateForPlate(matchedPlate);
                }
            } catch (error) {
                console.error('辨識過程發生錯誤:', error);
                if (!isAuto) showToast('辨識過程發生錯誤，請再試一次', 'error');
            } finally {
                scanOverlay.classList.add('hidden');
                isProcessing = false;
            }
        }

        // 目前社區切換時（後台切換社區會更新 csp_active_community_v1）：重新載入「該社區」的本機設定
        function reloadCommunitySettings() {
            loadLearningData();   // 車牌字典／字元混淆表（依社區分開）
            loadLprService();     // 在地 AI 服務位址（依社區分開）
            loadWhitelist();      // 車輛白名單（依社區分開）
            loadCommunityVehicles(); // 「車位管理」車輛資訊（依社區分開）
            loadCommunityVisitors(); // 「訪客登記」已核准車牌（依社區分開）
            loadCamDirections();  // 攝影機進場／離場設定（依社區分開）
            loadGateStates();     // 進場／離場柵門狀態（依社區分開）
            renderWhitelist();    // 若白名單分頁開啟，重新繪製
            renderGates();        // 重新繪製柵門燈號
            renderVehicleSpaceOptions(); // 重新填入車輛車位選項
            updateVehiclePanel(vehCurrentPlate, true); // 依目前車牌重新帶入車位
            applyCamDirection(activeCamKey);     // 套用目前攝影機的進場／離場設定
            updateWhitelistCount();
            updateLearningStats();
            // 來源選擇面板若開著，重新載入該社區的攝影機清單
            if (!cameraFallback.classList.contains('hidden')) {
                refreshLocalCameras();
                loadLaneCamerasIntoPicker();
            }
            showToast('已切換社區，已載入該社區的攝影機與設定', 'success');
        }

        // 頁面載入後同時啟動即時攝影機與 OCR 引擎
        function __nvInit() {
            refreshIcons();
            bindZoomInteractions();
            updateZoomUI();
            loadLearningData(); // 載入本機學習資料（車牌字典／混淆表）
            loadLprService();   // 載入在地 AI 服務位址（與車道辨識共用同一設定鍵）
            loadWhitelist();    // 載入本機車輛白名單
            loadCommunityVehicles(); // 載入「車位管理」同步的車輛資訊
            loadCommunityVisitors(); // 載入「訪客登記」已核准的訪客車牌
            loadCamDirections();     // 載入各攝影機的進場／離場設定
            loadGateStates();        // 載入進場／離場柵門狀態
            renderVehicleSpaceOptions();
            renderGates();
            applyCamDirection('__local__');
            // 「選擇來源」的車道攝影機切換時，同步進場／離場下拉顯示
            const rtspSelEl = document.getElementById('rtspCamSelect');
            if (rtspSelEl) rtspSelEl.addEventListener('change', syncCamDirectionSelect);
            // 白名單分類分頁（全部／社區車輛管理／訪客登記／臨時登記）
            const wlTabsEl = document.getElementById('whitelistTabs');
            if (wlTabsEl) {
                wlTabsEl.querySelectorAll('[data-wl-tab]').forEach((btn) => {
                    btn.addEventListener('click', () => setWhitelistTab(btn.getAttribute('data-wl-tab')));
                });
            }
            // 後台切換社區時（同源頁面寫入 csp_active_community_v1），重新載入該社區的本機設定
            __nvStorageHandler = (e) => {
                if (!e || !e.key) return;
                if (e.key === STORAGE_COMMUNITY) { reloadCommunitySettings(); return; }
                // 車位管理更新車輛資訊時，即時重新帶入車牌／車位
                if (e.key === scopeKey(STORAGE_VEHICLES)) {
                    loadCommunityVehicles();
                    renderVehicleSpaceOptions();
                    updateVehiclePanel(vehCurrentPlate, true);
                    return;
                }
                // 訪客登記更新時，即時重新帶入已核准的訪客車牌
                if (e.key === scopeKey(STORAGE_VISITORS)) {
                    loadCommunityVisitors();
                    return;
                }
                // 柵門狀態於其他視窗變更時同步
                if (e.key === scopeKey(STORAGE_GATES)) {
                    loadGateStates();
                    renderGates();
                }
            };
            window.addEventListener('storage', __nvStorageHandler);
            // 內嵌於後台時：隱藏本頁頁尾分頁列（改由外層後台的子分頁列控制）
            if (__nvEmbedded) {
                const tabbar = document.getElementById('appTabbar');
                if (tabbar) tabbar.classList.add('hidden');
            }
            switchTab('home');  // 預設顯示「首頁」分頁，並同步頁尾分頁按鈕狀態
            // 在地 AI 服務位址變更時即時儲存（並清除連線冷卻）
            if (lprSvcUrlInput) {
                lprSvcUrlInput.addEventListener('change', () => saveLprService(lprSvcUrlInput.value));
            }
            // 修正對話框快捷鍵：Enter 確認、Esc 取消
            const correctionInput = document.getElementById('correctionInput');
            if (correctionInput) {
                correctionInput.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); confirmCorrection(); }
                    else if (e.key === 'Escape') { e.preventDefault(); closeCorrectionModal(); }
                });
            }
            startCamera();
            initOCR();
            startPlateDetectLoop();
        }
        /* ------------------------------------------------------------------
         * 13. 頁尾分頁切換（首頁 / 白名單）
         * ------------------------------------------------------------------ */
        const TAB_ACTIVE_CLASSES = ['bg-cyan-600/20', 'text-cyan-300', 'border-cyan-500/30'];
        const TAB_IDLE_CLASSES = ['text-slate-300', 'border-slate-700', 'hover:text-white', 'hover:bg-slate-800'];

        function applyTabButtonStyle(btn, active) {
            if (!btn) return;
            btn.classList.remove(...TAB_ACTIVE_CLASSES, ...TAB_IDLE_CLASSES);
            btn.classList.add(...(active ? TAB_ACTIVE_CLASSES : TAB_IDLE_CLASSES));
        }

        function switchTab(name) {
            const tab = (name === 'whitelist' || name === 'device') ? name : 'home';
            const isHome = tab === 'home';
            const viewHome = document.getElementById('viewHome');
            const viewWhitelist = document.getElementById('viewWhitelist');
            const viewDevice = document.getElementById('viewDevice');
            if (viewHome) viewHome.classList.toggle('hidden', !isHome);
            if (viewWhitelist) viewWhitelist.classList.toggle('hidden', tab !== 'whitelist');
            if (viewDevice) viewDevice.classList.toggle('hidden', tab !== 'device');
            applyTabButtonStyle(document.getElementById('tabBtnHome'), isHome);
            applyTabButtonStyle(document.getElementById('tabBtnWhitelist'), tab === 'whitelist');
            applyTabButtonStyle(document.getElementById('tabBtnDevice'), tab === 'device');
            if (isHome) {
                try { drawPlateOverlay(); } catch (_e) {} // 切回首頁時重繪綠框
            } else if (tab === 'whitelist') {
                renderWhitelist();
            } else {
                renderGates();
                refreshGateHardware(); // 切到設備分頁：讀取柵門硬體狀態與可用 COM 埠
            }
            refreshIcons();
            // 內嵌於後台時，把目前分頁回報給外層，讓外層子分頁列同步高亮
            if (typeof __nvOnTabChange === 'function') {
                try { __nvOnTabChange(tab); } catch (_e) {}
            }
        }

        /* ------------------------------------------------------------------
         * 13-1. 設備（柵門）：進場／離場柵門的開啟／關閉狀態
         *   綠燈＝開啟、紅燈＝關閉。開啟／關閉會透過「在地服務」對 LCUS
         *   2 路繼電器送出指令（開門為脈衝），本機僅快取狀態，依社區分開。
         * ------------------------------------------------------------------ */
        const STORAGE_GATES = 'csp_gate_state'; // 柵門狀態儲存鍵（實際鍵名會再加社區後綴）
        let gateStates = { in: 'closed', out: 'closed' };
        let gateBusy = { in: false, out: false }; // 送出硬體指令中（避免重複點擊）
        let gateHwStatus = null;                  // 最近一次取得的硬體狀態

        function loadGateStates() {
            let obj = null;
            try { obj = JSON.parse(localStorage.getItem(scopeKey(STORAGE_GATES)) || 'null'); } catch (_e) { obj = null; }
            gateStates = {
                in: (obj && obj.in === 'open') ? 'open' : 'closed',
                out: (obj && obj.out === 'open') ? 'open' : 'closed',
            };
        }

        function saveGateStates() {
            try { localStorage.setItem(scopeKey(STORAGE_GATES), JSON.stringify(gateStates)); } catch (_e) {}
        }

        // 在地服務位址：與車牌辨識共用同一個服務（柵門端點為 /gate/*）
        function gateServiceBase() { return getLprServiceUrl(); }

        // 呼叫在地服務的柵門端點；失敗時丟出含說明的錯誤
        async function gateHttp(pathname, method, payload) {
            const base = gateServiceBase();
            if (!base) throw new Error('未設定在地服務位址（請先於「車道設定 → 車牌掃描設定」填入並測試連線）');
            const ctl = new AbortController();
            const timer = setTimeout(() => ctl.abort(), 6000);
            try {
                const r = await fetch(base + pathname, {
                    method: method || 'GET',
                    headers: payload ? { 'Content-Type': 'application/json' } : undefined,
                    body: payload ? JSON.stringify(payload) : undefined,
                    signal: ctl.signal,
                });
                const j = await r.json().catch(() => null);
                if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ('HTTP ' + r.status));
                return j;
            } finally { clearTimeout(timer); }
        }

        // 硬體狀態徽章
        const GATE_HW_BADGE_CLASSES = {
            ok: 'text-[10px] px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 shrink-0',
            warn: 'text-[10px] px-2 py-0.5 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-300 shrink-0',
            error: 'text-[10px] px-2 py-0.5 rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-300 shrink-0',
            idle: 'text-[10px] px-2 py-0.5 rounded-full border border-slate-700 bg-slate-800 text-slate-300 shrink-0',
        };
        function setGateHwBadge(state, text) {
            const el = document.getElementById('gateHwBadge');
            if (!el) return;
            el.className = GATE_HW_BADGE_CLASSES[state] || GATE_HW_BADGE_CLASSES.idle;
            el.textContent = text;
        }
        function setGateHwHint(text) {
            const el = document.getElementById('gateHwHint');
            if (el) el.textContent = text || '';
        }

        // 將硬體設定回填至表單
        function applyGateHwToForm(st) {
            if (!st || !st.config) return;
            const c = st.config;
            const portSel = document.getElementById('gatePortSelect');
            const baudSel = document.getElementById('gateBaudSelect');
            const chGateSel = document.getElementById('gateChGateSelect');
            const chLightSel = document.getElementById('gateChLightSelect');
            if (baudSel && c.baud) baudSel.value = String(c.baud);
            if (chGateSel && c.chGate) chGateSel.value = String(c.chGate);
            if (chLightSel && c.chLight) chLightSel.value = String(c.chLight);
            if (portSel && c.port) portSel.value = c.port;
        }

        // 讀取硬體狀態與可用 COM 埠
        async function refreshGateHardware() {
            if (!gateServiceBase()) {
                setGateHwBadge('idle', '未設定服務');
                setGateHwHint('請先於「車道設定 → 車牌掃描設定」設定在地服務位址');
                return;
            }
            setGateHwBadge('idle', '讀取中…');
            try {
                const st = await gateHttp('/gate/status');
                gateHwStatus = st;
                applyGateHwToForm(st);
                if (!st.installed) {
                    setGateHwBadge('error', '未安裝模組');
                    setGateHwHint('服務端未安裝 serialport，請於 tools\\lpr-service 執行 npm install');
                } else if (!st.config || !st.config.port) {
                    setGateHwBadge('warn', '未設定埠');
                    setGateHwHint('請選擇 COM 埠後按「儲存並測試」');
                } else if (st.connected) {
                    setGateHwBadge('ok', '已連線 ' + st.config.port);
                } else {
                    setGateHwBadge('warn', '待連線 ' + st.config.port);
                }
            } catch (e) {
                setGateHwBadge('error', '服務未連線');
                setGateHwHint('無法連線在地服務：' + (e.message || e));
                return;
            }
            try {
                const list = await gateHttp('/gate/ports');
                const sel = document.getElementById('gatePortSelect');
                if (sel) {
                    const ports = (list && list.ports) || [];
                    const want = (gateHwStatus && gateHwStatus.config && gateHwStatus.config.port) || sel.value || '';
                    sel.innerHTML = '<option value="">（未設定）</option>' + ports.map(p =>
                        `<option value="${escHtml(p.path)}">${escHtml(p.path)}${p.manufacturer ? ' · ' + escHtml(p.manufacturer) : ''}</option>`
                    ).join('');
                    sel.value = want;
                }
            } catch (e) {
                setGateHwHint('無法列出 COM 埠：' + (e.message || e));
            }
        }

        // 儲存硬體設定（COM 埠、鮑率、通道）
        async function saveGateHardware() {
            const portSel = document.getElementById('gatePortSelect');
            const baudSel = document.getElementById('gateBaudSelect');
            const chGateSel = document.getElementById('gateChGateSelect');
            const chLightSel = document.getElementById('gateChLightSelect');
            const payload = {
                port: portSel ? portSel.value : '',
                baud: baudSel ? parseInt(baudSel.value, 10) : 9600,
                chGate: chGateSel ? parseInt(chGateSel.value, 10) : 1,
                chLight: chLightSel ? parseInt(chLightSel.value, 10) : 2,
            };
            try {
                const st = await gateHttp('/gate/config', 'POST', payload);
                gateHwStatus = st;
                if (st.connected) setGateHwBadge('ok', '已連線 ' + st.config.port);
                else setGateHwBadge('warn', '待連線 ' + st.config.port);
                setGateHwHint('設定已儲存。可按「測 CH1／CH2」確認繼電器動作。');
                showToast('柵門硬體設定已儲存', 'success');
            } catch (e) {
                setGateHwBadge('error', '設定失敗');
                setGateHwHint('儲存失敗：' + (e.message || e));
                showToast('柵門硬體設定失敗', 'error');
            }
        }

        // 手動測試單一繼電器通道（導通約 0.8 秒）
        async function testGateRelay(channel) {
            try {
                setGateHwHint('送出測試指令 CH' + channel + ' …');
                await gateHttp('/gate/test', 'POST', { channel: channel, on: true });
                showToast('已導通 CH' + channel + '（請觀察 LED／繼電器）', 'success');
                setGateHwHint('已導通 CH' + channel + '（800ms 後自動放開）');
                setTimeout(() => { gateHttp('/gate/test', 'POST', { channel: channel, on: false }).catch(() => {}); }, 800);
            } catch (e) {
                setGateHwHint('測試失敗：' + (e.message || e));
                showToast('繼電器測試失敗', 'error');
            }
        }

        // 切換某側柵門的開啟／關閉（實際經在地服務輸出至繼電器）
        async function setGateOpen(side, isOpen, opts) {
            if (side !== 'in' && side !== 'out') return;
            const want = !!isOpen;
            if (want === (gateStates[side] === 'open')) return;
            if (gateBusy[side]) return;
            const silent = !!(opts && opts.silent);
            gateBusy[side] = true;
            renderGates();
            try {
                await gateHttp(want ? '/gate/open' : '/gate/close', 'POST', { side: side });
                gateStates[side] = want ? 'open' : 'closed';
                saveGateStates();
                if (!silent) showToast(want ? '已送出開門指令' : '已送出關門指令', 'success');
            } catch (e) {
                setGateHwHint('柵門指令失敗：' + (e.message || e));
                if (!silent) showToast('柵門硬體指令失敗：' + (e.message || e), 'error');
            } finally {
                gateBusy[side] = false;
                renderGates();
            }
        }

        function toggleGate(side) {
            setGateOpen(side, gateStates[side] !== 'open');
        }

        // 車牌是否在可通行白名單內
        function isPlateWhitelisted(plate) {
            const key = normalizePlateKey(plate);
            if (!key) return false;
            return plateWhitelist.some(e => normalizePlateKey(e.plate) === key);
        }

        // 白名單車牌辨識成功 → 依攝影機方向開啟對應柵門（進場／離場）
        function openGateForPlate(plate) {
            if (!isPlateWhitelisted(plate)) return false;
            const side = (currentCamDirection === 'out') ? 'out' : 'in';
            showToast(`白名單車牌 ${plate}：開啟${side === 'out' ? '離場' : '進場'}柵門`, 'success');
            setGateOpen(side, true, { silent: true });
            return true;
        }

        // 依狀態繪製進場／離場柵門的燈號與文字
        function renderGates() {
            [{ side: 'in', suffix: 'In' }, { side: 'out', suffix: 'Out' }].forEach(g => {
                const open = gateStates[g.side] === 'open';
                const busy = !!gateBusy[g.side];
                const light = document.getElementById('gateLight' + g.suffix);
                const text = document.getElementById('gateText' + g.suffix);
                const btn = document.getElementById('gateBtn' + g.suffix);
                if (light) {
                    light.className = 'w-20 h-20 rounded-full border-4 transition-all ' + (open
                        ? 'bg-emerald-500 border-emerald-300 shadow-[0_0_35px_#22c55e]'
                        : 'bg-rose-500 border-rose-300 shadow-[0_0_20px_#ef4444]');
                }
                if (text) {
                    text.textContent = open ? '開啟' : '關閉';
                    text.className = 'mt-4 text-base font-semibold ' + (open ? 'text-emerald-400' : 'text-rose-400');
                }
                if (btn) {
                    btn.disabled = busy;
                    btn.textContent = busy ? '處理中…' : (open ? '關閉柵門' : '開啟柵門');
                    btn.className = 'mt-4 px-5 py-1.5 rounded-lg text-xs font-semibold transition-colors ' + (busy
                        ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
                        : (open ? 'bg-rose-600 hover:bg-rose-500 text-white' : 'bg-emerald-600 hover:bg-emerald-500 text-white'));
                }
            });
        }

        /* ------------------------------------------------------------------
         * 14. 車輛白名單（可通行車牌清單；僅存本機 localStorage，不上雲）
         * ------------------------------------------------------------------ */
        const STORAGE_WHITELIST = 'csp_plate_whitelist'; // 車輛白名單儲存鍵（實際鍵名會再加社區後綴，各社區獨立）
        let plateWhitelist = [];
        let whitelistTab = 'all'; // 白名單目前顯示的分頁：all／community／visitor／manual

        // 白名單來源分類（白名單分為三個部分）
        const WL_SRC_COMMUNITY = 'community'; // 社區「車輛管理」名單（由車位管理同步）
        const WL_SRC_VISITOR = 'visitor';     // 「訪客登記」核准通過的訪客車牌
        const WL_SRC_MANUAL = 'manual';       // 臨時手動登記車牌

        // 判斷白名單項目的來源；相容舊資料（先前自動帶入者備註為「社區車輛」）
        function normalizeWlSource(src, note) {
            if (src === WL_SRC_COMMUNITY || src === WL_SRC_VISITOR || src === WL_SRC_MANUAL) return src;
            return (String(note || '').trim() === '社區車輛') ? WL_SRC_COMMUNITY : WL_SRC_MANUAL;
        }

        function loadWhitelist() {
            try {
                const arr = JSON.parse(localStorage.getItem(scopeKey(STORAGE_WHITELIST)) || '[]');
                plateWhitelist = Array.isArray(arr)
                    ? arr.filter(x => x && typeof x.plate === 'string' && x.plate)
                        .map(x => ({
                            plate: x.plate,
                            note: (typeof x.note === 'string') ? x.note : '',
                            addedAt: x.addedAt || '',
                            source: normalizeWlSource(x.source, x.note)
                        }))
                    : [];
            } catch (_e) { plateWhitelist = []; }
        }
        function saveWhitelist() {
            try { localStorage.setItem(scopeKey(STORAGE_WHITELIST), JSON.stringify(plateWhitelist)); } catch (_e) {}
        }

        // 將本社區「車位管理／車輛管理」的車輛車牌帶入白名單的「社區車輛管理」分類：
        // 以目前車輛名單為準重建「社區車輛」來源項目（移除已不在名單者、補上缺少者），
        // 不影響「訪客登記」與「臨時手動登記」的項目。若尚未取得車輛快取則不更動白名單。
        function syncCommunityVehiclesToWhitelist() {
            if (!communityVehiclesKnown) { renderWhitelist(); return; }
            let changed = false;
            const desired = new Map();
            for (const v of communityVehicles) {
                const plate = normalizeWhitelistPlate(v && v.plate);
                if (!plate) continue;
                const key = plate.toUpperCase();
                if (!desired.has(key)) desired.set(key, plate);
            }
            const before = plateWhitelist.length;
            plateWhitelist = plateWhitelist.filter(e => !(e.source === WL_SRC_COMMUNITY && !desired.has(e.plate.toUpperCase())));
            if (plateWhitelist.length !== before) changed = true;
            for (const [key, plate] of desired) {
                if (plateWhitelist.some(e => e.plate.toUpperCase() === key)) continue;
                plateWhitelist.push({ plate: plate, note: '社區車輛', addedAt: new Date().toISOString(), source: WL_SRC_COMMUNITY });
                changed = true;
            }
            if (changed) saveWhitelist();
            renderWhitelist();
        }

        // 將本社區「訪客登記」中已核准且有車牌的訪客帶入白名單的「訪客登記（已核准）」分類：
        // 以目前訪客名單為準重建「訪客」來源項目，不影響其他來源；尚未取得訪客快取時不更動白名單。
        function syncVisitorsToWhitelist() {
            if (!communityVisitorsKnown) { renderWhitelist(); return; }
            let changed = false;
            const desired = new Map();
            for (const v of communityVisitors) {
                const plate = normalizeWhitelistPlate(v && v.plate);
                if (!plate) continue;
                const key = plate.toUpperCase();
                if (!desired.has(key)) desired.set(key, { plate: plate, v: v });
            }
            const before = plateWhitelist.length;
            plateWhitelist = plateWhitelist.filter(e => !(e.source === WL_SRC_VISITOR && !desired.has(e.plate.toUpperCase())));
            if (plateWhitelist.length !== before) changed = true;
            for (const [key, rec] of desired) {
                if (plateWhitelist.some(e => e.plate.toUpperCase() === key)) continue;
                const v = rec.v || {};
                const parts = [];
                if (v.name) parts.push('訪客 ' + v.name);
                if (v.unit) parts.push(v.unit);
                plateWhitelist.push({ plate: rec.plate, note: parts.join(' · '), addedAt: new Date().toISOString(), source: WL_SRC_VISITOR });
                changed = true;
            }
            if (changed) saveWhitelist();
            renderWhitelist();
        }

        // 正規化車牌輸入：轉大寫並去除符號；符合台灣常見格式時補回連字號
        function normalizeWhitelistPlate(raw) {
            const s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            if (s.length < 4 || s.length > 10) return null;
            if (/^[A-Z]{3}\d{4}$/.test(s) || /^[A-Z]{2}\d{4}$/.test(s)) return s.slice(0, -4) + '-' + s.slice(-4);
            return s;
        }

        function updateWhitelistCount() {
            const el = document.getElementById('whitelistCount');
            if (el) el.textContent = plateWhitelist.length;
        }

        function addWhitelistEntry() {
            const plateInput = document.getElementById('whitelistPlateInput');
            const noteInput = document.getElementById('whitelistNoteInput');
            const plate = normalizeWhitelistPlate(plateInput ? plateInput.value : '');
            if (!plate) { showToast('車牌格式不正確，請輸入 4~10 碼英數字', 'error'); return; }
            const note = noteInput ? noteInput.value.trim() : '';
            const exist = plateWhitelist.find(e => e.plate.toUpperCase() === plate.toUpperCase());
            if (exist) {
                exist.note = note;
                showToast(`已更新白名單：${plate}`, 'success');
            } else {
                plateWhitelist.unshift({ plate: plate, note: note, addedAt: new Date().toISOString(), source: WL_SRC_MANUAL });
                showToast(`已加入白名單：${plate}`, 'success');
            }
            saveWhitelist();
            if (plateInput) plateInput.value = '';
            if (noteInput) noteInput.value = '';
            renderWhitelist();
        }

        function removeWhitelistEntry(plate) {
            plateWhitelist = plateWhitelist.filter(e => e.plate !== plate);
            saveWhitelist();
            renderWhitelist();
            showToast(`已移除白名單：${plate}`, 'success');
        }

        function clearWhitelist() {
            const manualCount = plateWhitelist.filter(e => e.source === WL_SRC_MANUAL).length;
            if (!manualCount) { showToast('沒有「臨時手動登記」的車牌可清空', 'info'); return; }
            if (!window.confirm('確定要清空「臨時手動登記」的車牌嗎？\n（社區車輛管理與訪客登記名單由來源自動同步，不受影響）')) return;
            plateWhitelist = plateWhitelist.filter(e => e.source !== WL_SRC_MANUAL);
            saveWhitelist();
            renderWhitelist();
            showToast('已清空臨時手動登記車牌', 'success');
        }

        function exportWhitelist() {
            downloadJSON({
                generatedAt: new Date().toISOString(),
                whitelist: plateWhitelist
            }, `ALPR_白名單_${new Date().toISOString().slice(0, 10)}.json`);
            showToast('已匯出白名單', 'success');
        }

        function importWhitelist(event) {
            const input = event && event.target;
            const file = input && input.files && input.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => {
                try {
                    const json = JSON.parse(String(reader.result || '[]'));
                    const arr = Array.isArray(json) ? json : (Array.isArray(json.whitelist) ? json.whitelist : []);
                    let added = 0;
                    for (const it of arr) {
                        const plate = normalizeWhitelistPlate(it && (it.plate || it));
                        if (!plate) continue;
                        const note = (it && typeof it.note === 'string') ? it.note : '';
                        const exist = plateWhitelist.find(e => e.plate.toUpperCase() === plate.toUpperCase());
                        if (exist) { if (note) exist.note = note; continue; }
                        plateWhitelist.push({ plate: plate, note: note, addedAt: (it && it.addedAt) || new Date().toISOString(), source: normalizeWlSource(it && it.source, note) });
                        added++;
                    }
                    saveWhitelist();
                    renderWhitelist();
                    showToast(`已匯入白名單（新增 ${added} 筆）`, 'success');
                } catch (_e) {
                    showToast('匯入失敗：檔案格式錯誤', 'error');
                } finally {
                    if (input) input.value = '';
                }
            };
            reader.onerror = () => { showToast('匯入失敗：無法讀取檔案', 'error'); if (input) input.value = ''; };
            reader.readAsText(file);
        }

        // 白名單三個部分的顯示設定（順序：社區車輛管理 → 訪客登記（已核准） → 臨時手動登記）
        const WL_SECTIONS = [
            { key: WL_SRC_COMMUNITY, label: '社區「車輛管理」名單', hint: '由車位管理自動帶入', removable: false },
            { key: WL_SRC_VISITOR, label: '「訪客登記」已核准車牌', hint: '由訪客登記自動帶入', removable: false },
            { key: WL_SRC_MANUAL, label: '臨時手動登記車牌', hint: '可手動新增／刪除', removable: true },
        ];

        // 白名單分頁按鈕樣式
        const WL_TAB_ACTIVE = ['bg-cyan-600/20', 'text-cyan-300', 'border-cyan-500/30'];
        const WL_TAB_IDLE = ['text-slate-300', 'border-slate-700', 'hover:text-white', 'hover:bg-slate-800'];

        // 更新分頁按鈕的高亮與各分類數量
        function updateWhitelistTabs() {
            const wrap = document.getElementById('whitelistTabs');
            if (!wrap) return;
            const counts = {
                all: plateWhitelist.length,
                [WL_SRC_COMMUNITY]: plateWhitelist.filter(e => e.source === WL_SRC_COMMUNITY).length,
                [WL_SRC_VISITOR]: plateWhitelist.filter(e => e.source === WL_SRC_VISITOR).length,
                [WL_SRC_MANUAL]: plateWhitelist.filter(e => e.source === WL_SRC_MANUAL).length,
            };
            wrap.querySelectorAll('[data-wl-tab]').forEach(btn => {
                const key = btn.getAttribute('data-wl-tab');
                const active = key === whitelistTab;
                btn.classList.remove(...WL_TAB_ACTIVE, ...WL_TAB_IDLE);
                btn.classList.add(...(active ? WL_TAB_ACTIVE : WL_TAB_IDLE));
                const cnt = btn.querySelector('[data-wl-tab-count]');
                if (cnt) cnt.textContent = counts[key] != null ? counts[key] : 0;
            });
        }

        // 切換白名單分頁（all／community／visitor／manual）
        function setWhitelistTab(tab) {
            whitelistTab = (tab === WL_SRC_COMMUNITY || tab === WL_SRC_VISITOR || tab === WL_SRC_MANUAL) ? tab : 'all';
            renderWhitelist();
        }

        // 建立單一白名單列；自動同步來源不提供刪除（需由來源端異動）
        function buildWhitelistRow(e, removable) {
            const row = document.createElement('div');
            row.className = 'flex items-center justify-between gap-3 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2';

            const left = document.createElement('div');
            left.className = 'min-w-0';
            const plateEl = document.createElement('div');
            plateEl.className = 'font-mono font-bold text-white text-sm tracking-wider';
            plateEl.textContent = e.plate;
            left.appendChild(plateEl);

            const metaParts = [];
            if (e.note) metaParts.push(e.note);
            if (e.addedAt) { try { metaParts.push('加入：' + new Date(e.addedAt).toLocaleString()); } catch (_e) {} }
            if (metaParts.length) {
                const noteEl = document.createElement('div');
                noteEl.className = 'text-[11px] text-slate-400 truncate';
                noteEl.textContent = metaParts.join(' · ');
                left.appendChild(noteEl);
            }
            row.appendChild(left);

            if (removable) {
                const del = document.createElement('button');
                del.className = 'p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition-colors shrink-0';
                del.title = '刪除';
                del.innerHTML = '<i data-lucide="trash-2" class="w-4 h-4"></i>';
                del.addEventListener('click', () => removeWhitelistEntry(e.plate));
                row.appendChild(del);
            } else {
                const tag = document.createElement('span');
                tag.className = 'text-[10px] text-slate-500 shrink-0 whitespace-nowrap';
                tag.textContent = '自動同步';
                row.appendChild(tag);
            }
            return row;
        }

        function renderWhitelist() {
            const listEl = document.getElementById('whitelistList');
            if (!listEl) return;
            updateWhitelistTabs();
            const searchEl = document.getElementById('whitelistSearch');
            const q = (searchEl ? searchEl.value : '').trim().toUpperCase();
            const match = (e) => !q || e.plate.toUpperCase().includes(q) || String(e.note || '').toUpperCase().includes(q);

            // 依目前分頁挑選要顯示的分類（all 顯示全部三類）
            const sections = whitelistTab === 'all' ? WL_SECTIONS : WL_SECTIONS.filter(s => s.key === whitelistTab);
            const shown = plateWhitelist.filter(e => sections.some(s => s.key === e.source) && match(e));

            listEl.innerHTML = '';

            if (!shown.length) {
                const empty = document.createElement('div');
                empty.className = 'h-full flex flex-col items-center justify-center text-center p-6 text-slate-500';
                const msg = q
                    ? '沒有符合搜尋的車牌'
                    : (whitelistTab === 'all' ? '尚無白名單車輛，請由上方新增' : '此分類目前無車牌');
                empty.innerHTML = '<i data-lucide="shield-off" class="w-10 h-10 mb-2 opacity-30"></i><p class="text-sm">' + msg + '</p>';
                listEl.appendChild(empty);
                updateWhitelistCount();
                refreshIcons();
                return;
            }

            // 依來源分區顯示（» 全部分頁顯示三個部分）
            for (const sec of sections) {
                const items = plateWhitelist.filter(e => e.source === sec.key && match(e));
                if (q && !items.length) continue; // 搜尋中：略過沒有結果的分類

                const group = document.createElement('div');
                group.className = 'space-y-2';

                const head = document.createElement('div');
                head.className = 'flex items-center justify-between gap-2 px-1 pt-1';
                const leftHd = document.createElement('div');
                leftHd.className = 'flex items-center gap-2 min-w-0';
                const title = document.createElement('span');
                title.className = 'text-xs font-semibold text-slate-200 truncate';
                title.textContent = sec.label;
                const cnt = document.createElement('span');
                cnt.className = 'text-[11px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full shrink-0';
                cnt.textContent = items.length;
                leftHd.appendChild(title);
                leftHd.appendChild(cnt);
                const hint = document.createElement('span');
                hint.className = 'text-[10px] text-slate-500 truncate';
                hint.textContent = sec.hint;
                head.appendChild(leftHd);
                head.appendChild(hint);
                group.appendChild(head);

                if (!items.length) {
                    const none = document.createElement('div');
                    none.className = 'text-[11px] text-slate-500 px-3 py-2 border border-dashed border-slate-800 rounded-xl';
                    none.textContent = '目前無資料';
                    group.appendChild(none);
                } else {
                    for (const e of items) group.appendChild(buildWhitelistRow(e, sec.removable));
                }
                listEl.appendChild(group);
            }

            updateWhitelistCount();
            refreshIcons();
        }

        /* ==================================================================
         * 內嵌元件匯出：供 admin.js「車道辨識」模組以非 iframe 方式整合
         * ================================================================== */
        // HTML 內嵌事件（onclick／onchange／oninput…）改以 __NV.* 呼叫本區函式
        window.__NV = {
            // 由外層後台呼叫：切換分頁、重新帶入「車位管理」車輛與「訪客登記」核准車牌
            switchTab: switchTab,
            reloadVehicles: function () {
                loadCommunityVehicles();
                loadCommunityVisitors();
                renderVehicleSpaceOptions();
                updateVehiclePanel(vehCurrentPlate, true);
            },
            // HTML 內嵌事件所引用的函式
            openSourcePicker: openSourcePicker,
            closeSourcePicker: closeSourcePicker,
            startCamera: startCamera,
            toggleAutoScan: toggleAutoScan,
            processCurrentFrame: processCurrentFrame,
            handleImageUpload: handleImageUpload,
            useSelectedLocalCamera: useSelectedLocalCamera,
            useSelectedRtspCamera: useSelectedRtspCamera,
            onCamDirectionChange: onCamDirectionChange,
            testLprService: testLprService,
            nudgeZoom: nudgeZoom,
            onZoomChange: onZoomChange,
            resetZoom: resetZoom,
            onThresholdChange: onThresholdChange,
            openLearningPanel: openLearningPanel,
            closeLearningPanel: closeLearningPanel,
            saveDictionaryFromTextarea: saveDictionaryFromTextarea,
            exportSamples: exportSamples,
            exportLearningData: exportLearningData,
            clearLearningData: clearLearningData,
            exportCSV: exportCSV,
            clearHistory: clearHistory,
            promptCorrection: promptCorrection,
            confirmCorrection: confirmCorrection,
            closeCorrectionModal: closeCorrectionModal,
            addWhitelistEntry: addWhitelistEntry,
            removeWhitelistEntry: removeWhitelistEntry,
            clearWhitelist: clearWhitelist,
            exportWhitelist: exportWhitelist,
            importWhitelist: importWhitelist,
            renderWhitelist: renderWhitelist,
            renderGates: renderGates,
            toggleGate: toggleGate,
            refreshGateHardware: refreshGateHardware,
            saveGateHardware: saveGateHardware,
            testGateRelay: testGateRelay,
            // 卸載時清理：停止計時器、串流與 OCR 引擎
            teardown: function () {
                try { isAutoScanning = false; } catch (_e) {}
                try { if (autoScanTimer) { clearInterval(autoScanTimer); autoScanTimer = null; } } catch (_e) {}
                try { if (plateDetectTimer) { clearInterval(plateDetectTimer); plateDetectTimer = null; } } catch (_e) {}
                try { stopRtspPlayback(); } catch (_e) {}
                try { if (tesseractWorker) { tesseractWorker.terminate(); tesseractWorker = null; } } catch (_e) {}
                try { if (__nvStorageHandler) window.removeEventListener('storage', __nvStorageHandler); } catch (_e) {}
                try { __nvStorageHandler = null; } catch (_e) {}
            },
        };
        __nvInit();
        return window.__NV;

  }
  // ==== 移植結束 ====

  function mount(host, opts) {
    if (!host) return null;
    destroy();
    injectStyle();
    var embedded = !!(opts && opts.embedded);
    host.innerHTML = '<div class="nv-root' + (embedded ? ' nv-embedded' : '') + '">' + MARKUP + '</div>';
    __instance = bootParkingV2(opts || {});
    __instance.host = host;
    return {
      switchTab: function (t) { try { if (__instance && __instance.switchTab) __instance.switchTab(t); } catch (_e) {} },
      reloadVehicles: function () { try { if (__instance && __instance.reloadVehicles) __instance.reloadVehicles(); } catch (_e) {} },
      destroy: destroy,
    };
  }

  function destroy() {
    if (__instance) {
      try { __instance.teardown(); } catch (_e) {}
      var h = __instance.host;
      if (h) { try { h.innerHTML = ''; } catch (_e) {} }
      __instance = null;
    }
    try { if (window.__NV) window.__NV = null; } catch (_e) {}
  }

  window.NwParkingV2View = { mount: mount, destroy: destroy };
})();
