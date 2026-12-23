@echo off
title Now-playing helper
if exist "%~dp0now-playing.ps1" goto run
echo now-playing.ps1 is missing. Right-click the ZIP, choose "Extract All",
echo then start this file from the extracted folder.
goto end
:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0now-playing.ps1"
:end
pause
