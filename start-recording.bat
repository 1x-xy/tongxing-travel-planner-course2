@echo off
cd /d "%~dp0"
echo Starting Tongxing Travel Planner (desktop)...
npm start
if errorlevel 1 (
  echo.
  echo Start failed. Please run: npm install
  pause
)
