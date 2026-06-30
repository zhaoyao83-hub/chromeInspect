@echo off
setlocal

set "PORT=9222"
set "USER_DATA_DIR=%TEMP%\chrome-inspect-debug-profile"

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
) else if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" (
  set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"
) else (
  echo 未找到 chrome.exe，请确认已安装 Google Chrome。
  exit /b 1
)

if not exist "%USER_DATA_DIR%" mkdir "%USER_DATA_DIR%"

start "" "%CHROME%" --remote-debugging-port=%PORT% --user-data-dir="%USER_DATA_DIR%"

echo Chrome 已以调试模式启动 (端口 %PORT%)
echo User data dir: %USER_DATA_DIR%

endlocal
