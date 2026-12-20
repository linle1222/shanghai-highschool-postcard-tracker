@echo off
cd /d "%~dp0"
set "RUNTIME=node_modules\.runtime\node_modules\node-win-x64\bin\node.exe"
if not exist "%RUNTIME%" set "RUNTIME=node"
"%RUNTIME%" server.mjs
pause

