@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "PORT=8765"
set "URL=http://127.0.0.1:%PORT%"

:: Clean up any previous listener on port 8765 so restart works cleanly
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }" >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano 2^>nul ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
timeout /t 1 /nobreak >nul

:: Prefer Python backend (app.py) for local Windows usage
where python >nul 2>&1
if %errorlevel%==0 (
  python -c "import fastapi, uvicorn, telethon" >nul 2>&1
  if not !errorlevel!==0 (
    echo [首次运行] 正在安装本地运行依赖 ^(fastapi / uvicorn / telethon^)...
    python -m pip install -r requirements.txt
    if not !errorlevel!==0 (
      echo [错误] Python 依赖安装失败，请检查网络或手动运行: pip install -r requirements.txt
      pause
      exit /b 1
    )
  )

  set "PY_BIN=python"
  where pythonw >nul 2>&1
  if !errorlevel!==0 set "PY_BIN=pythonw"

  set "VBS_FILE=%TEMP%\gdl_console_silent_start.vbs"
  > "!VBS_FILE!" echo Set sh = CreateObject^("WScript.Shell"^)
  >> "!VBS_FILE!" echo sh.CurrentDirectory = "%~dp0"
  >> "!VBS_FILE!" echo sh.Run """!PY_BIN!"" ""%~dp0app.py""", 0, False
  wscript.exe //nologo "!VBS_FILE!"

  powershell -NoProfile -Command "for ($i=0; $i -lt 25; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { break } } catch {}; Start-Sleep -Milliseconds 300 }" >nul 2>&1
  start "" "%URL%"
  exit /b 0
)

:: Fallback to Node.js backend (server.ts) if Python is not installed
where node >nul 2>&1
if %errorlevel%==0 (
  if not exist "%~dp0node_modules" (
    echo [首次运行] 正在安装 Node.js 依赖...
    call npm install
    if not !errorlevel!==0 (
      echo [错误] npm install 失败，请检查网络连接。
      pause
      exit /b 1
    )
  )

  set "VBS_FILE=%TEMP%\gdl_console_silent_start.vbs"
  > "!VBS_FILE!" echo Set sh = CreateObject^("WScript.Shell"^)
  >> "!VBS_FILE!" echo sh.CurrentDirectory = "%~dp0"
  >> "!VBS_FILE!" echo sh.Run "cmd /c set PORT=%PORT%&& npx tsx server.ts", 0, False
  wscript.exe //nologo "!VBS_FILE!"

  powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { break } } catch {}; Start-Sleep -Milliseconds 300 }" >nul 2>&1
  start "" "%URL%"
  exit /b 0
)

echo 未检测到 Python 或 Node.js，请先安装 Python 3.10+ 后再双击启动。
pause
exit /b 1
