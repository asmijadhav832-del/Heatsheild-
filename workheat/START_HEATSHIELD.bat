@echo off
setlocal EnableExtensions
title HeatShield Launcher

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "BACKEND_DIR=%ROOT_DIR%\backend"
set "LOGS_DIR=%ROOT_DIR%\logs"
set "PID_FILE=%ROOT_DIR%\.heatshield.pids"
set "BACKEND_URL=http://127.0.0.1:3000"
set "FRONTEND_URL=http://127.0.0.1:5500"

echo ==================================================
echo   HeatShield - Starting Backend ^& Frontend
echo ==================================================

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not on PATH.
    echo Please install Node.js LTS from https://nodejs.org/ and try again.
    pause
    exit /b 1
)

for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [OK] Node.js detected: %NODE_VER%

if not exist "%BACKEND_DIR%\server.js" (
    echo [ERROR] Could not find backend\server.js in "%ROOT_DIR%".
    pause
    exit /b 1
)

if not exist "%BACKEND_DIR%\node_modules" (
    echo [INFO] Installing backend dependencies using npm.cmd...
    pushd "%BACKEND_DIR%"
    call npm.cmd install
    if errorlevel 1 (
        popd
        echo [ERROR] npm.cmd install failed. Check your network connection and try again.
        pause
        exit /b 1
    )
    popd
) else (
    echo [OK] Backend dependencies present.
)

if not exist "%BACKEND_DIR%\.env" (
    echo [WARNING] backend\.env not found!
    echo Copy backend\.env.example to backend\.env and add your WEATHER_API_KEY for live weather.
)

if not exist "%LOGS_DIR%" mkdir "%LOGS_DIR%"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$root = '%ROOT_DIR%';" ^
  "$backendDir = '%BACKEND_DIR%';" ^
  "$pidFile = '%PID_FILE%';" ^
  "$logsDir = '%LOGS_DIR%';" ^
  "function Test-PortListening([int]$port) { return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }" ^
  "function Test-HeatShieldHealth([string]$url) { try { $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2; return ($r.StatusCode -eq 200) } catch { return $false } }" ^
  "$pids = @();" ^
  "if (Test-Path $pidFile) { try { $old = Get-Content $pidFile -Raw | ConvertFrom-Json; if ($old.backendPid) { $pids += $old.backendPid }; if ($old.frontendPid) { $pids += $old.frontendPid } } catch {} }" ^
  "$backendPid = $null;" ^
  "if (Test-PortListening 3000) {" ^
  "  if (Test-HeatShieldHealth 'http://127.0.0.1:3000/api/health') { Write-Host '[OK] HeatShield backend already running on port 3000.' }" ^
  "  else { Write-Error 'Port 3000 is already occupied by another application. Stop that application first.' }" ^
  "} else {" ^
  "  $bp = Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory $backendDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logsDir 'backend.out.log') -RedirectStandardError (Join-Path $logsDir 'backend.err.log') -PassThru;" ^
  "  $backendPid = $bp.Id;" ^
  "  Write-Host ('[INFO] Started HeatShield backend (PID ' + $backendPid + ')');" ^
  "}" ^
  "$frontendPid = $null;" ^
  "if (Test-PortListening 5500) {" ^
  "  if (Test-HeatShieldHealth 'http://127.0.0.1:5500/index.html') { Write-Host '[OK] HeatShield frontend already running on port 5500.' }" ^
  "  else { Write-Error 'Port 5500 is already occupied by another application. Stop that application first.' }" ^
  "} else {" ^
  "  $fp = Start-Process -FilePath 'node' -ArgumentList 'frontend-server.js' -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logsDir 'frontend.out.log') -RedirectStandardError (Join-Path $logsDir 'frontend.err.log') -PassThru;" ^
  "  $frontendPid = $fp.Id;" ^
  "  Write-Host ('[INFO] Started HeatShield frontend (PID ' + $frontendPid + ')');" ^
  "}" ^
  "$existing = @{}; if (Test-Path $pidFile) { try { $tmp = Get-Content $pidFile -Raw | ConvertFrom-Json; $existing.backendPid = $tmp.backendPid; $existing.frontendPid = $tmp.frontendPid } catch {} };" ^
  "if ($backendPid) { $existing.backendPid = $backendPid };" ^
  "if ($frontendPid) { $existing.frontendPid = $frontendPid };" ^
  "$existing | ConvertTo-Json | Set-Content -Path $pidFile -Encoding UTF8;" ^
  "$readyB = $false; $readyF = $false;" ^
  "for ($i = 0; $i -lt 30; $i++) {" ^
  "  if (-not $readyB) { $readyB = Test-HeatShieldHealth 'http://127.0.0.1:3000/api/health' }" ^
  "  if (-not $readyF) { $readyF = Test-HeatShieldHealth 'http://127.0.0.1:5500/index.html' }" ^
  "  if ($readyB -and $readyF) { break }" ^
  "  if ($backendPid -and -not (Get-Process -Id $backendPid -ErrorAction SilentlyContinue)) { $errTxt = Get-Content (Join-Path $logsDir 'backend.err.log') -Raw -ErrorAction SilentlyContinue; Write-Error ('Backend exited unexpectedly: ' + $errTxt) }" ^
  "  if ($frontendPid -and -not (Get-Process -Id $frontendPid -ErrorAction SilentlyContinue)) { $errTxt = Get-Content (Join-Path $logsDir 'frontend.err.log') -Raw -ErrorAction SilentlyContinue; Write-Error ('Frontend exited unexpectedly: ' + $errTxt) }" ^
  "  Start-Sleep -Milliseconds 500;" ^
  "}" ^
  "if (-not $readyB -or -not $readyF) { Write-Error 'Timed out waiting for HeatShield servers to become ready. Check logs/ folder.' }" ^
  "Write-Host '[OK] Both HeatShield servers are ready!'"

if errorlevel 1 (
    echo.
    echo [ERROR] HeatShield failed to start. See logs\backend.err.log and logs\frontend.err.log.
    pause
    exit /b 1
)

echo.
echo [OK] HeatShield Single Unified Link (Frontend + Backend): %BACKEND_URL%/
echo [OK] HeatShield Frontend Server: %FRONTEND_URL%/
echo [INFO] Opening HeatShield in your default browser...
if "%HEATSHIELD_NO_BROWSER%"=="1" (
    echo [INFO] HEATSHIELD_NO_BROWSER=1 set; skipping browser launch.
) else (
    start "" "%BACKEND_URL%/results.html"
)
echo [INFO] Run STOP_HEATSHIELD.bat when you want to shut down the servers.
exit /b 0
