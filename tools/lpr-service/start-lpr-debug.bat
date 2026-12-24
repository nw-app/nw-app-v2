@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo  在地車牌辨識服務 - 除錯模式
echo  會將每次輸入的裁切影像儲存到 debug\ 資料夾
echo ============================================
echo.

set LPR_DEBUG=1
call start-lpr.bat
