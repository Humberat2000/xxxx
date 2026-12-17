@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "PORT=8765"
set "URL=http://127.0.0.1:%PORT%"

echo ==================================================
echo   X / Telegram 媒体下载控制台 正在启动...
echo ==================================================
echo [1/4] 正在清理端口 %PORT% 的旧服务进程...

powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort %PORT% -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }" >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano 2^>nul ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
timeout /t 1 /nobreak >nul

:: Prefer Python backend (app.py) for local Windows usage
python -c "import sys" >nul 2>&1
if %errorlevel%==0 (
  echo [2/4] 检测到 Python，正在检查运行依赖...
  python -c "import fastapi, uvicorn, telethon, socks, PIL" >nul 2>&1
  if not !errorlevel!==0 (
    echo [首次运行] 正在安装 Python 运行依赖 ^(fastapi / uvicorn / telethon / PySocks / Pillow^)...
    python -m pip install -r requirements.txt
    if not !errorlevel!==0 (
      echo [错误] Python 依赖安装失败，请检查网络或手动运行: pip install -r requirements.txt
      pause
      exit /b 1
    )
  )

  echo [3/4] 正在检查前端构建文件...
  set "NEED_BUILD=0"
  if not exist "%~dp0dist\index.html" (
    set "NEED_BUILD=1"
  ) else (
    powershell -NoProfile -Command "$dist = (Get-Item '%~dp0dist\index.html').LastWriteTimeUtc; $newer = Get-ChildItem -Path '%~dp0src','%~dp0index.html','%~dp0package.json' -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTimeUtc -gt $dist } | Select-Object -First 1; if ($newer) { exit 10 }" >nul 2>&1
    if !errorlevel!==10 set "NEED_BUILD=1"
  )
  if "!NEED_BUILD!"=="1" (
    where npm >nul 2>&1
    if !errorlevel!==0 (
      if not exist "%~dp0node_modules" (
        echo [首次运行] 正在安装前端依赖 ^(npm install^)...
        call npm install
        if not !errorlevel!==0 (
          echo [重试] 正在尝试兼容模式 ^(npm install --legacy-peer-deps^)...
          call npm install --legacy-peer-deps
          if not !errorlevel!==0 (
            echo [错误] npm install 失败，请检查上方报错信息或网络连接。
            pause
            exit /b 1
          )
        )
      )
      set "HAD_DIST=0"
      if exist "%~dp0dist\index.html" set "HAD_DIST=1"
      echo [构建] 检测到前端需要构建或源码已更新，正在执行 npm run build...
      call npm run build
      if not !errorlevel!==0 (
        if "!HAD_DIST!"=="1" (
          echo [警告] 前端重新构建失败，将沿用现有的 dist\index.html 继续启动服务。
        ) else (
          echo [错误] 前端构建失败且缺少 dist\index.html，请检查上方报错信息。
          pause
          exit /b 1
        )
      )
    ) else if not exist "%~dp0dist\index.html" (
      echo [错误] 缺少前端构建目录 dist\index.html，且未检测到 Node.js / npm，无法自动构建。
      echo 请先安装 Node.js ^(LTS^) 后再次双击启动，或先在有 Node.js 的电脑运行 npm run build 后复制 dist 目录过来。
      pause
      exit /b 1
    )
  )

  if exist "%~dp0runtime_startup.log" del /f /q "%~dp0runtime_startup.log" >nul 2>&1
  set "PY_BIN=python"
  where pythonw >nul 2>&1
  if !errorlevel!==0 set "PY_BIN=pythonw"

  echo [4/4] 正在启动后台服务 ^(端口 %PORT%^)...
  set "VBS_FILE=%TEMP%\gdl_console_silent_start.vbs"
  > "!VBS_FILE!" echo Set sh = CreateObject^("WScript.Shell"^)
  >> "!VBS_FILE!" echo sh.CurrentDirectory = "%~dp0"
  >> "!VBS_FILE!" echo sh.Run """!PY_BIN!"" ""%~dp0app.py""", 0, False
  wscript.exe //nologo "!VBS_FILE!"

  powershell -NoProfile -Command "$ok=$false; for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { $ok=$true; break } } catch {}; Start-Sleep -Milliseconds 300 }; if (-not $ok) { exit 1 }" >nul 2>&1
  if not !errorlevel!==0 (
    echo [错误] 后台服务启动超时或异常退出，未能访问 %URL%/api/health
    if exist "%~dp0runtime_startup.log" (
      echo ---- 启动日志 runtime_startup.log ----
      type "%~dp0runtime_startup.log"
      echo --------------------------------------
    )
    pause
    exit /b 1
  )

  echo 启动成功！正在打开浏览器: %URL%
  start "" "%URL%"
  timeout /t 1 /nobreak >nul
  exit /b 0
)

:: Fallback to Node.js backend (server.ts) if Python is not installed
where node >nul 2>&1
if %errorlevel%==0 (
  echo [2/4] 未检测到 Python，改用 Node.js 后端启动...
  if not exist "%~dp0node_modules" (
    echo [首次运行] 正在安装 Node.js 依赖 ^(npm install^)...
    call npm install
    if not !errorlevel!==0 (
      echo [重试] 正在尝试兼容模式 ^(npm install --legacy-peer-deps^)...
      call npm install --legacy-peer-deps
      if not !errorlevel!==0 (
        echo [错误] npm install 失败，请检查上方报错信息或网络连接。
        pause
        exit /b 1
      )
    )
  )

  echo [3/4] 正在启动 Node.js 服务 ^(端口 %PORT%^)...
  set "VBS_FILE=%TEMP%\gdl_console_silent_start.vbs"
  > "!VBS_FILE!" echo Set sh = CreateObject^("WScript.Shell"^)
  >> "!VBS_FILE!" echo sh.CurrentDirectory = "%~dp0"
  >> "!VBS_FILE!" echo sh.Run "cmd /c set PORT=%PORT%&& npx tsx server.ts > ""%~dp0runtime_startup.log"" 2>&1", 0, False
  wscript.exe //nologo "!VBS_FILE!"

  echo [4/4] 正在等待服务就绪...
  powershell -NoProfile -Command "$ok=$false; for ($i=0; $i -lt 35; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing '%URL%/api/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { $ok=$true; break } } catch {}; Start-Sleep -Milliseconds 300 }; if (-not $ok) { exit 1 }" >nul 2>&1
  if not !errorlevel!==0 (
    echo [错误] Node.js 服务启动超时或异常退出，未能访问 %URL%/api/health
    if exist "%~dp0runtime_startup.log" (
      echo ---- 启动日志 runtime_startup.log ----
      type "%~dp0runtime_startup.log"
      echo --------------------------------------
    )
    pause
    exit /b 1
  )

  echo 启动成功！正在打开浏览器: %URL%
  start "" "%URL%"
  timeout /t 1 /nobreak >nul
  exit /b 0
)

echo [错误] 未检测到 Python 或 Node.js，请先安装 Python 3.10+ 或 Node.js 后再双击启动。
pause
exit /b 1
