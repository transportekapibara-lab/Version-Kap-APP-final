@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0DESINSTALAR-SCS-TELEMETRIA.ps1"
pause
