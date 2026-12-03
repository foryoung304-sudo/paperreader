@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo [Paper Reader] 正在构建公网 PWA 并部署到 Cloudflare Pages（首次运行会弹出浏览器登录一次）...
call npm run build:pwa
if errorlevel 1 pause & exit /b 1
call npx wrangler pages deploy dist/client --project-name paper-reader
pause
