@echo off
setlocal enabledelayedexpansion

echo ============================================================
echo    LinkResurrector - Auto-Setup (Native Host & Daemon)
echo ============================================================
echo.

node "%~dp0server\install.mjs" %~1

if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [Error] Installation failed. Ensure Node.js 18+ is installed.
) else (
    echo.
    echo ============================================================
    echo [OK] Native Helper and Auto-Start Daemon are ready!
    echo ============================================================
)

echo.
pause
