@echo off
setlocal
chcp 65001 >nul
set "NODE_OPTIONS="
"%~dp0cli-portable\node.exe" "%~dp0load-images.mjs" %*
set "checkResult=%errorlevel%"
pause
exit /b %checkResult%
