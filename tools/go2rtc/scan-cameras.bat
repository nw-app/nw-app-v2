@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==========================================
echo  LAN Camera Scan  (Lane Recognition)
echo ==========================================
echo.
echo Usage:
echo   scan-cameras.bat                auto-detect local subnet
echo   scan-cameras.bat 192.168.0      scan the given /24 subnet
echo.
echo Scanning, please wait a few seconds...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scan-cameras.ps1" %*

echo.
pause
