@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-go2rtc.ps1"
echo.
pause
