@echo off
cd /d "%~dp0"
if not exist "node_modules" (
  echo Installing dependencies for the first run...
  call npm install
  if errorlevel 1 (
    echo Dependency installation failed.
    pause
    exit /b 1
  )
)
echo Starting Scribble...
echo Browser URL: http://127.0.0.1:5173/workspace.html
call npm run dev -- --host 127.0.0.1 --port 5173
pause
