$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js was not found. Install Node.js LTS from https://nodejs.org first." -ForegroundColor Red
  Read-Host "Press Enter to close"
  exit 1
}

if (-not (Test-Path "node_modules")) {
  Write-Host "Installing dependencies for the first run..." -ForegroundColor Cyan
  npm install
}

Write-Host "Starting Scribble..." -ForegroundColor Green
Write-Host "Browser URL: http://127.0.0.1:5173/workspace.html" -ForegroundColor Yellow
npm run dev -- --host 127.0.0.1 --port 5173
