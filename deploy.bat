@echo off
setlocal
cd /d "%~dp0"

where npx >nul 2>nul
if errorlevel 1 (
  echo Node.js/npx not found. Install Node.js from https://nodejs.org and try again.
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install || exit /b 1
)

call npx wrangler whoami >nul 2>nul
if errorlevel 1 (
  echo Not logged in to Cloudflare. Opening browser to log in...
  call npx wrangler login || exit /b 1
)

echo Deploying weware-waitlist...
call npx wrangler deploy
if errorlevel 1 (
  echo Deploy failed.
  exit /b 1
)

echo.
echo Deployed. Live at https://weware.ai
endlocal
