<#
  scan-cameras.ps1 — 區網攝影機掃描（車道辨識 / QAi 生活網）

  用途：掃描本機所在的區網，找出可能是 IP 攝影機的裝置（開放 RTSP 554 / ONVIF 2020 等埠），
        方便在後台「車道辨識 → 車道設定」快速填入攝影機 IP。
  用法：
    scan-cameras.bat                 自動偵測本機網段並掃描（192.168.x.1 ~ 192.168.x.254）
    scan-cameras.bat 192.168.0       指定網段（前三段）
  備註：本工具只做 TCP 連線探測，不會登入、不會修改任何裝置設定。
#>
param(
  [string]$Subnet = "",
  [int]$TimeoutMs = 900
)

$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

# 常見攝影機／網路裝置埠：
#   554=RTSP、2020=Tapo ONVIF、80/8080/8000=網頁介面、443/8443=HTTPS、8554=RTSP 轉發
$PORTS = @(554, 2020, 80, 8080, 8000, 443, 8443, 8554)

# 由本機網路卡取得區網前三段（例如 192.168.0）
function Get-LocalSubnets {
  $subs = New-Object System.Collections.Generic.List[string]
  try { $addrs = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop } catch { return $subs }
  foreach ($a in $addrs) {
    $ip = [string]$a.IPAddress
    if (-not $ip) { continue }
    if ($ip -match '^(127\.|169\.254\.|0\.)') { continue }
    if ($a.PrefixOrigin -eq 'WellKnown') { continue }
    $p = $ip.Split('.')
    if ($p.Length -ne 4) { continue }
    $s = $p[0] + '.' + $p[1] + '.' + $p[2]
    if (-not $subs.Contains($s)) { [void]$subs.Add($s) }
  }
  return $subs
}

# 本機所有 IPv4 位址（掃描時略過自己，避免把本機服務當成攝影機）
function Get-LocalIpSet {
  $set = @{}
  try {
    foreach ($a in (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop)) {
      if ($a.IPAddress) { $set[[string]$a.IPAddress] = $true }
    }
  } catch {}
  return $set
}

# 對一批 IP 的指定埠同時發起連線，等待 TimeoutMs 後回傳有連上的 IP（速度快，整體只花一次等待時間）
function Test-PortBatch {
  param([string[]]$Ips, [int]$Port, [int]$TimeoutMs)
  $clients = New-Object System.Collections.Generic.List[object]
  foreach ($ip in $Ips) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.BeginConnect($ip, $Port, $null, $null) | Out-Null } catch {}
    [void]$clients.Add([pscustomobject]@{ IP = $ip; Client = $c })
  }
  Start-Sleep -Milliseconds $TimeoutMs
  $open = New-Object System.Collections.Generic.List[string]
  foreach ($x in $clients) {
    $isOpen = $false
    try { $isOpen = [bool]$x.Client.Connected } catch { $isOpen = $false }
    if ($isOpen) { [void]$open.Add($x.IP) }
    try { $x.Client.Close(); $x.Client.Dispose() } catch {}
  }
  return $open
}

Write-Host "============================================="
Write-Host " 區網攝影機掃描（車道辨識 / QAi 生活網）"
Write-Host "============================================="
Write-Host ""
Write-Host ("掃描埠：{0}" -f ($PORTS -join ', '))
Write-Host ""

# 決定要掃描的網段
$subnets = @()
if ($Subnet) {
  $s = $Subnet.Trim().TrimEnd('.')
  if ($s -match '^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$') { $s = ($s.Split('.')[0..2] -join '.') }
  if ($s -match '^\d{1,3}\.\d{1,3}\.\d{1,3}$') { $subnets = @($s) }
}
if ($subnets.Count -eq 0) { $subnets = @(Get-LocalSubnets) }

if (-not $subnets -or $subnets.Count -eq 0) {
  Write-Host "找不到可掃描的網段。請改用參數指定，例如："
  Write-Host "  scan-cameras.bat 192.168.0"
  Write-Host ""
  exit 1
}

$localIpSet = Get-LocalIpSet
$allCamIps = New-Object System.Collections.Generic.List[string]

foreach ($sub in $subnets) {
  Write-Host ("── 網段 {0}.0/24 ──" -f $sub)
  $ips = @()
  for ($i = 1; $i -le 254; $i++) { $ips += ("{0}.{1}" -f $sub, $i) }

  $openMap = @{}
  foreach ($port in $PORTS) {
    $open = @(Test-PortBatch -Ips $ips -Port $port -TimeoutMs $TimeoutMs)
    foreach ($ip in $open) {
      if (-not $openMap.ContainsKey($ip)) { $openMap[$ip] = New-Object System.Collections.Generic.List[int] }
      [void]$openMap[$ip].Add($port)
    }
    Write-Host ("   埠 {0,-5} → {1} 台有回應" -f $port, $open.Count)
  }

  $cams = @()
  $others = @()
  foreach ($ip in ($openMap.Keys | Sort-Object { [version]$_ })) {
    if ($localIpSet.ContainsKey($ip)) { continue }
    $ports = @($openMap[$ip] | Sort-Object)
    $rec = [pscustomobject]@{ IP = $ip; Ports = $ports }
    if (($ports -contains 554) -or ($ports -contains 2020)) { $cams += $rec } else { $others += $rec }
  }

  Write-Host ""
  if ($cams.Count -eq 0) {
    Write-Host "  疑似攝影機：0 台"
  } else {
    Write-Host ("  疑似攝影機（{0} 台；開放 RTSP 554 / ONVIF 2020）：" -f $cams.Count)
    foreach ($c in $cams) {
      Write-Host ("    {0,-15} 埠：{1}" -f $c.IP, ($c.Ports -join ', '))
      [void]$allCamIps.Add($c.IP)
    }
  }
  if ($others.Count -gt 0) {
    Write-Host ("  其他有開放埠的裝置（{0} 台，供參考）：" -f $others.Count)
    foreach ($o in $others) { Write-Host ("    {0,-15} 埠：{1}" -f $o.IP, ($o.Ports -join ', ')) }
  }
  Write-Host ""
}

Write-Host "============================================="
if ($allCamIps.Count -gt 0) {
  Write-Host "疑似攝影機 IP 清單（複製下面整段，貼到後台「車道設定」的掃描框）："
  Write-Host ""
  Write-Host ("  " + ($allCamIps -join ', '))
} else {
  Write-Host "未找到疑似攝影機（開放 554／2020 的裝置）。"
  Write-Host "若確定有攝影機，請確認它與本機在同一網段、已開機，或改用參數指定網段："
  Write-Host "  scan-cameras.bat 192.168.0"
}
Write-Host "============================================="
