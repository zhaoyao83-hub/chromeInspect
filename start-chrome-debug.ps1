param(
  [string]$UserDataDir = "$env:TEMP\chrome-inspect-debug-profile",
  [int]$Port = 9222
)

$chromeCandidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
)

$chrome = $chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $chrome) {
  Write-Error "未找到 chrome.exe，请确认已安装 Google Chrome。"
  exit 1
}

New-Item -ItemType Directory -Force -Path $UserDataDir | Out-Null

$args = @(
  "--remote-debugging-port=$Port",
  "--user-data-dir=$UserDataDir"
)

Start-Process -FilePath $chrome -ArgumentList $args

Write-Host "Chrome 已以调试模式启动 (端口 $Port)"
Write-Host "User data dir: $UserDataDir"
