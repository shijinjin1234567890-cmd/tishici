@echo off
rem Build the Prompt First Aid tray app. Run this ONCE.
pushd "%~dp0"
C:////Windows////Microsoft.NET////Framework64////v4.0.30319////csc.exe /nologo /target:winexe /platform:anycpu /out:TrayApp.exe /reference:System.dll /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Net.Http.dll TrayApp.cs
echo.
echo compiler exit code = %errorlevel%
if exist TrayApp.exe (echo SUCCESS: TrayApp.exe created) else (echo FAILED: no TrayApp.exe)
popd
pause
