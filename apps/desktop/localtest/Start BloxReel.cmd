@echo off
setlocal
title BloxReel test
rem Double-click to start BloxReel on Windows. It installs nothing: it only says what is missing.
set "ROOT=%~dp0"
if not exist "%ROOT%apps\desktop\localtest\start.mjs" set "ROOT=%~dp0..\..\..\"
if not exist "%ROOT%apps\desktop\localtest\start.mjs" (
  echo   Files are missing. Unzip the whole folder first, then start again.
  goto bad
)
cd /d "%ROOT%"
echo.
echo   BloxReel test
echo.
set "PATH=%PATH%;%USERPROFILE%\.cargo\bin;%ProgramFiles%\nodejs"
where node >nul 2>nul || (
  echo   Node.js 22 or newer is needed. Get it from https://nodejs.org and start again.
  goto bad
)
where cargo >nul 2>nul || (
  echo   Rust is needed. Get it from https://rustup.rs and start again.
  echo   It also asks for the Microsoft C++ Build Tools: say yes.
  goto bad
)
node "apps\desktop\localtest\start.mjs"
if errorlevel 1 goto bad
exit /b 0
:bad
echo.
if not defined BLOXREEL_NO_PAUSE pause
exit /b 1
