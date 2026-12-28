@echo off
setlocal
cd /d "%~dp0"
if exist "%~dp0release\AgentRoom-Community-1.7.0.exe" (
  start "" "%~dp0release\AgentRoom-Community-1.7.0.exe"
  exit /b 0
)
echo AgentRoom-Community-1.7.0.exe is missing. See README.md for build instructions.
pause
exit /b 1
