@echo off
rem ---------------------------------------------------------------------------
rem  RE GYM - start the presentation instance.
rem
rem  Double-click this file, or run from a terminal:
rem      demo.cmd                (keep the existing demo data)
rem      demo.cmd --reset        (rebuild the demo data from scratch)
rem      demo.cmd --port 3301    (if port 3300 is busy)
rem
rem  It prints the laptop URL, the phone URL and the sign-in details.
rem  Leave this window open while presenting; close it (or Ctrl+C) to stop.
rem ---------------------------------------------------------------------------
chcp 65001 >nul
setlocal

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js was not found on PATH.
  echo   Install Node 24 or later from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)

cd /d "%~dp0"
node "%~dp0server\scripts\demo.mjs" %*
set EXITCODE=%ERRORLEVEL%

if not "%EXITCODE%"=="0" (
  echo.
  echo   The demo stopped with exit code %EXITCODE%.
  echo   Try: demo.cmd --reset
  echo.
)

pause
exit /b %EXITCODE%
