@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ========================================
echo   KAPIBARA WEB - Generador de EXE
echo ========================================
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instala Node.js LTS desde https://nodejs.org y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)
echo [1/2] Instalando dependencias necesarias...
call npm install
if errorlevel 1 (
  echo.
  echo Hubo un error instalando dependencias. Revisa tu conexion a Internet e intenta nuevamente.
  pause
  exit /b 1
)
echo.
echo [2/2] Generando instalador y version portable...
call npm run dist
if errorlevel 1 (
  echo.
  echo No se pudo generar el EXE. Copia el error y solicita ayuda.
  pause
  exit /b 1
)
echo.
echo Listo. Busca los ejecutables en la carpeta dist.
explorer "%~dp0dist"
pause
