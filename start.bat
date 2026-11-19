@echo off
rem Fallback launcher (keeps a console window open; ASCII only on purpose)
setlocal
set "BASE=%~dp0"
"%BASE%nodejs\node.exe" "%BASE%open.js"
endlocal
