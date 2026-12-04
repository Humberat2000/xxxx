@echo off
chcp 65001 >nul
title X / Twitter Media Downloader Console
cd /d "%~dp0"

echo ========================================================
echo   X / Twitter 媒体下载控制台 - 本地启动器
echo ========================================================
echo.

if not exist "app.py" goto :NO_APP
if not exist "index.html" goto :NO_INDEX

set "PY_CMD="
python -c "import sys" >nul 2>&1
if %errorlevel%==0 set "PY_CMD=python"
if not "%PY_CMD%"=="" goto :FOUND_PY

py -3 -c "import sys" >nul 2>&1
if %errorlevel%==0 set "PY_CMD=py -3"
if not "%PY_CMD%"=="" goto :FOUND_PY

where python3 >nul 2>&1
if %errorlevel%==0 (
    python3 -c "import sys" >nul 2>&1
    if %errorlevel%==0 set "PY_CMD=python3"
)
if not "%PY_CMD%"=="" goto :FOUND_PY

echo [错误] 未检测到可用的 Python 环境！
echo 请前往 https://www.python.org/downloads/ 下载安装 Python 3.10+，
echo 安装时请务必勾选 "Add Python to PATH"。
echo.
pause
exit /b 1

:FOUND_PY
echo [1/3] 检测到 Python:
%PY_CMD% --version
echo.

echo [2/3] 正在检查运行依赖 (fastapi, uvicorn)...
%PY_CMD% -c "import fastapi, uvicorn" >nul 2>&1
if %errorlevel%==0 goto :DEPS_OK

echo 正在自动安装依赖，请稍候...
%PY_CMD% -m pip install -r requirements.txt
if %errorlevel%==0 goto :DEPS_OK

echo.
echo [提示] 默认源安装失败，尝试使用国内镜像源安装...
%PY_CMD% -m pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
if %errorlevel%==0 goto :DEPS_OK

echo.
echo [错误] 依赖安装失败！请尝试手动打开 cmd 运行:
echo   %PY_CMD% -m pip install fastapi uvicorn
echo.
pause
exit /b 1

:DEPS_OK
echo 依赖已就绪。
echo.

if exist "gallery-dl.exe" goto :START_SERVER
where gallery-dl.exe >nul 2>&1
if %errorlevel%==0 goto :START_SERVER
echo [提示] 未在当前目录找到 gallery-dl.exe，
echo 稍后请将 gallery-dl.exe 放到本文件夹中。
echo.

:START_SERVER
echo [3/3] 正在启动本地服务并用 Chrome 打开控制台...
echo 地址: http://127.0.0.1:8765 （运行期间请勿关闭本黑框）
echo.

set "AUTO_OPEN_CHROME=1"
%PY_CMD% -m uvicorn app:app --host 127.0.0.1 --port 8765 --log-level warning

echo.
echo 服务已停止运行（退出码: %errorlevel%）。
pause
exit /b 0

:NO_APP
echo [错误] 当前目录下找不到 app.py！
echo 请确认 启动.bat、app.py、index.html、requirements.txt 在同一个文件夹中。
echo 当前目录: %cd%
echo.
pause
exit /b 1

:NO_INDEX
echo [错误] 当前目录下找不到 index.html！
echo 请确认 启动.bat、app.py、index.html、requirements.txt 在同一个文件夹中。
echo 当前目录: %cd%
echo.
pause
exit /b 1
