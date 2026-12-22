@echo off
cd /d "%~dp0"
title KAPIBARA LIVE - SCS Telemetry
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0KAPIBARA-LIVE-AGENT.ps1"
echo.
pause
