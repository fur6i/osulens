@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
if not exist "local\desktop\osu!lens.exe" (
    echo Build the desktop window once with python desktop\build.py --shortcut
    pause
    exit /b 1
)
start "" "local\desktop\osu!lens.exe"
