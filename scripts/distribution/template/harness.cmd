@echo off
cd /d "%~dp0"
if "%~1"=="" (echo Usage: harness.cmd doctor ^| demo ^| demo:dry-run ^| cases -- validate FILE & exit /b 0)
call npm run --silent %*
