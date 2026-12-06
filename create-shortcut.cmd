@echo off
rem Creates a "Poker Tiler" shortcut on the desktop pointing to PokerTiler.cmd.
cd /d "%~dp0"
powershell -NoProfile -Command "$desktop = [Environment]::GetFolderPath('Desktop'); $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'Poker Tiler.lnk')); $lnk.TargetPath = '%~dp0PokerTiler.cmd'; $lnk.WorkingDirectory = '%~dp0'; $lnk.Save()"
if errorlevel 1 (echo No se pudo crear el acceso directo.) else (echo Acceso directo "Poker Tiler" creado en el escritorio.)
