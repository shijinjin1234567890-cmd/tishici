@echo off
rem Fallback launcher (keeps a console window open; ASCII only on purpose)
rem Prefers the bundled runtime in .\nodejs, falls back to Node on PATH.
setlocal
set "BASE=%~dp0"

if exist "%BASE%nodejs\node.exe" (
  "%BASE%nodejs\node.exe" "%BASE%open.js"
  if errorlevel 1 goto :failed
  goto :done
)

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js not found.
  echo   Either install Node 18+ from https://nodejs.org
  echo   or put a portable node.exe into: %BASE%nodejs\
  echo.
  pause
  goto :done
)

node "%BASE%open.js"
if errorlevel 1 goto :failed
goto :done

:failed
echo.
echo   Startup failed. A page should have opened with the reason.
echo   If it did not, read server.log / launcher.log in this folder.
echo.
pause

:done
endlocal
