@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  西北會議系統 - 在地車牌辨識服務 (LPR Service)
echo  自架、不上雲；僅在本機／區網提供辨識 API
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [錯誤] 找不到 Node.js，請先安裝 Node.js LTS：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] 首次執行，正在安裝套件（需連網下載，僅第一次）...
  echo.
  call npm install
  if errorlevel 1 (
    echo.
    echo [錯誤] npm install 失敗，請檢查網路後重試。
    pause
    exit /b 1
  )
  echo.
)

rem 柵門控制（LCUS 繼電器）需要 serialport；若先前已安裝舊版套件則補裝
if not exist "node_modules\serialport" (
  echo [補] 安裝柵門控制所需套件 serialport ...
  call npm install serialport
  if errorlevel 1 (
    echo [警告] serialport 安裝失敗，柵門硬體控制將無法使用（車牌辨識仍可正常運作）。
  )
  echo.
)

echo [2/2] 啟動服務（使用車牌專用 ONNX 模型）...
echo.
echo 提示：若需除錯（儲存每次輸入影像），請執行： start-lpr-debug.bat
echo.
node server.mjs

echo.
echo 服務已停止。
pause
