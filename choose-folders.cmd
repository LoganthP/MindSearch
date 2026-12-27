@echo off
rem Double-click to choose the folders that MindSearch may read.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\choose-folders.ps1" %*
echo.
pause
