# 車道辨識 - go2rtc 轉流服務 一鍵啟動（Windows）
# 用途：將 TP-Link Tapo C230 的 RTSP 串流轉為瀏覽器可讀的 HLS / JPEG 快照。
# 首次執行若找不到 go2rtc.exe，會自動下載最新版。
$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $root

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  車道辨識 - go2rtc 轉流服務（Tapo C230）" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

$config = Join-Path $root "go2rtc.yaml"
if (-not (Test-Path -LiteralPath $config)) {
  Write-Host "[錯誤] 找不到 go2rtc.yaml，請確認設定檔存在。" -ForegroundColor Red
  exit 1
}

function Resolve-Go2rtcExe {
  $p = Join-Path $root "go2rtc.exe"
  if (Test-Path -LiteralPath $p) { return $p }
  $found = Get-ChildItem -LiteralPath $root -Filter "go2rtc*.exe" -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { return $found.FullName }
  return $null
}

$exe = Resolve-Go2rtcExe
if (-not $exe) {
  Write-Host "[資訊] 找不到 go2rtc 執行檔，正在下載最新版本..." -ForegroundColor Yellow
  $url = "https://github.com/AlexxIT/go2rtc/releases/latest/download/go2rtc_win64.zip"
  $zip = Join-Path $root "go2rtc_win64.zip"
  try {
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $root -Force
    Remove-Item -LiteralPath $zip -Force
  } catch {
    Write-Host ("[錯誤] 下載或解壓縮失敗：" + $_.Exception.Message) -ForegroundColor Red
    Write-Host ("請改為手動下載：" + $url) -ForegroundColor Red
    exit 1
  }
  $exe = Resolve-Go2rtcExe
  if (-not $exe) {
    Write-Host "[錯誤] 解壓縮後仍找不到 go2rtc 執行檔。" -ForegroundColor Red
    exit 1
  }
  Write-Host "[完成] go2rtc 已就緒。" -ForegroundColor Green
  Write-Host ""
}

# 取得本機區域 IP，用於組出可直接填入頁面的網址
$ip = ""
try {
  $ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.PrefixOrigin -ne "WellKnown" } |
    Select-Object -First 1 -ExpandProperty IPAddress)
} catch {}
if (-not $ip) { $ip = "本機IP" }

Write-Host "提示：服務啟動後，於「車道辨識」頁面「影像來源」填入：" -ForegroundColor Cyan
Write-Host ("  HLS 串流：   http://{0}:1984/api/stream.m3u8?src=tapo_c230" -f $ip)
Write-Host ("  JPEG 快照：  http://{0}:1984/api/frame.jpeg?src=tapo_c230" -f $ip)
Write-Host ""
Write-Host "[資訊] 啟動 go2rtc（按 Ctrl+C 可結束）..." -ForegroundColor Yellow
Write-Host ""

& $exe -config $config

Write-Host ""
Write-Host "[資訊] go2rtc 已結束。" -ForegroundColor Yellow
