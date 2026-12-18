@echo off
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  python serve.py --open
) else (
  py -3 serve.py --open
)
if errorlevel 1 pause
