@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "ZIP=go2rtc_win64.zip"
set "URL=https://github.com/AlexxIT/go2rtc/releases/latest/download/go2rtc_win64.zip"

echo ==========================================
echo  go2rtc 一鍵啟動（車道辨識 / QAi 生活網）
echo ==========================================
echo.

rem 先找本資料夾內任何 go2rtc 執行檔（go2rtc.exe 或 go2rtc_windows_amd64.exe 等）
set "EXE="
for %%F in (go2rtc.exe) do if not defined EXE if exist "%%F" set "EXE=%%F"
for %%F in (go2rtc_windows_amd64.exe) do if not defined EXE if exist "%%F" set "EXE=%%F"
if not defined EXE for %%F in (go2rtc*.exe) do if not defined EXE set "EXE=%%F"

if not defined EXE (
  echo [1/2] 找不到 go2rtc 執行檔，開始下載...（約 10 MB，請稍候）
  powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -OutFile '%ZIP%' } catch { Write-Host $_.Exception.Message; exit 1 }"
  if not exist "%ZIP%" (
    echo.
    echo 下載失敗。請手動下載後解壓到本資料夾：
    echo   %URL%
    echo.
    pause
    exit /b 1
  )
  echo [2/2] 解壓縮...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Expand-Archive -LiteralPath '%ZIP%' -DestinationPath '.' -Force"
  del /q "%ZIP%" >nul 2>nul
  for %%F in (go2rtc.exe) do if not defined EXE if exist "%%F" set "EXE=%%F"
  if not defined EXE for %%F in (go2rtc*.exe) do if not defined EXE set "EXE=%%F"
)

if not defined EXE (
  echo.
  echo 仍找不到 go2rtc 執行檔，請手動下載並解壓到本資料夾後，再執行本檔。
  echo   %URL%
  echo.
  pause
  exit /b 1
)

if not exist "go2rtc.yaml" (
  echo 提醒：找不到 go2rtc.yaml，將以預設值啟動（沒有任何攝影機來源）。
  echo.
)

echo 正在啟動 go2rtc...
echo   - 執行檔  ：%EXE%
echo   - 設定檔  ：go2rtc.yaml
echo   - 網頁介面：http://localhost:1984
echo   - 關閉本視窗即停止 go2rtc
echo.
"%EXE%" -config go2rtc.yaml

echo.
echo go2rtc 已結束。
pause
