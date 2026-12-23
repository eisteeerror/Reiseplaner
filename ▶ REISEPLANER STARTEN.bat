@echo off
rem Doppelklick startet den Reiseplaner im Browser.
rem Alle Pfade mit %~dp0 (Ordner dieser Datei): Windows sucht Programme sonst nicht im aktuellen Ordner.
cd /d "%~dp0"
if exist "%~dp0Reiseplaner.exe" (
  "%~dp0Reiseplaner.exe"
  pause
  exit /b
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js fehlt. Bitte installieren: https://nodejs.org  ^(LTS-Version^), danach erneut starten.
  pause
  exit /b 1
)
if not exist "%~dp0node_modules" (
  echo Erster Start: installiere Pakete ...
  call npm install --prefix "%~dp0." --no-audit --no-fund
)
node "%~dp0src\server.js"
pause
