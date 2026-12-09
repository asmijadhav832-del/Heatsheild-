@echo off
setlocal EnableExtensions
title HeatShield Shutdown

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "PID_FILE=%ROOT_DIR%\.heatshield.pids"

echo ==================================================
echo   HeatShield - Stopping Managed Servers
echo ==================================================

if not exist "%PID_FILE%" (
    echo [INFO] No launcher PID file found ^(.heatshield.pids^). Nothing to stop.
    exit /b 0
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$pidFile = '%PID_FILE%';" ^
  "try { $data = Get-Content $pidFile -Raw | ConvertFrom-Json } catch { Write-Host '[WARN] Could not parse .heatshield.pids'; Remove-Item $pidFile -Force -ErrorAction SilentlyContinue; exit 0 }" ^
  "$targets = @($data.backendPid, $data.frontendPid) | Where-Object { $_ -and ($_ -is [int] -or $_ -is [long]) };" ^
  "foreach ($id in $targets) {" ^
  "  $proc = Get-Process -Id $id -ErrorAction SilentlyContinue;" ^
  "  if ($proc -and $proc.ProcessName -eq 'node') {" ^
  "    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue;" ^
  "    Write-Host ('[OK] Stopped HeatShield node process PID ' + $id);" ^
  "  } elseif ($proc) {" ^
  "    Write-Host ('[SKIP] PID ' + $id + ' is not node.exe (' + $proc.ProcessName + '); left untouched.');" ^
  "  } else {" ^
  "    Write-Host ('[INFO] PID ' + $id + ' already exited.');" ^
  "  }" ^
  "}" ^
  "Remove-Item $pidFile -Force -ErrorAction SilentlyContinue;" ^
  "Write-Host '[OK] HeatShield servers stopped safely.'"

exit /b 0
