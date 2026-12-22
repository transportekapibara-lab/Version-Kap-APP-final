@echo off
cd /d "%~dp0"
title Instalar SCS Telemetry SDK para KAPIBARA
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0INSTALAR-SCS-TELEMETRIA.ps1"
if errorlevel 1 (
  echo.
  echo No se pudo instalar el plugin. Revisa el mensaje anterior.
  pause
)
