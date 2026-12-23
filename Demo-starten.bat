@echo off
rem Wie die Start-Datei REISEPLANER STARTEN, aber mit AUSGEDACHTEN Bahnpreisen (zum Ausprobieren der Oberflaeche).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js fehlt. Bitte installieren: https://nodejs.org  ^(LTS-Version^), danach erneut starten.
  pause
  exit /b 1
)
if not exist "%~dp0node_modules" call npm install --prefix "%~dp0." --no-audit --no-fund
node "%~dp0src\demo-server.js"
pause
