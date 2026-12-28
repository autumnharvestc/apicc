@echo off
setlocal
chcp 65001 >nul
set "NODE_OPTIONS="
"%~dp0cli-portable\node.exe" "%~dp0verify-files.mjs" %*
set "checkResult=%errorlevel%"
pause
exit /b %checkResult%
