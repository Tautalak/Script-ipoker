@echo off
rem Poker Tiler launcher: runs elevated, updates itself and opens the menu.
setlocal
cd /d "%~dp0"

rem Winamax may run as administrator; moving its windows then needs admin too.
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

title Poker Tiler
echo Buscando actualizaciones...
where git >nul 2>&1 && git pull --ff-only --quiet
if errorlevel 1 echo (No se pudo actualizar; se usa la version actual.)
rem Reinstall dependencies only when package-lock.json is newer than the installed tree.
node -e "const f=require('fs');try{process.exit(f.statSync('package-lock.json').mtimeMs>f.statSync('node_modules/.package-lock.json').mtimeMs?1:0)}catch{process.exit(1)}"
if errorlevel 1 (
  echo Instalando dependencias...
  call npm.cmd install --no-audit --no-fund --loglevel=error >nul
)
title Poker Tiler
if not exist config.json copy config.example.json config.json >nul

node src\cli.ts menu
if errorlevel 1 pause
