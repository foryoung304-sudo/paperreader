@echo off
chcp 65001 >nul
echo ====================================================
echo   墨韵研读 · Paper Reader Studio (本地科研读论文工作台)
echo ====================================================
cd /d "%~dp0"
if not exist "node_modules" (
  echo 首次运行，正在安装依赖...
  call npm install
)
if not exist "dist\client\index.html" (
  echo 正在构建前端资源...
  call npm run build
)
echo 正在启动本地服务: http://127.0.0.1:3847
start "" http://127.0.0.1:3847
call npm run start
pause
