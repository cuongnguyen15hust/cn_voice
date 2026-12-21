@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    echo Dang khoi tao moi truong Python...
    python -m venv .venv
    .\.venv\Scripts\pip.exe install -r requirements.txt
)
echo Dang khoi dong CN Voice Studio...
.\.venv\Scripts\python.exe app.py
pause
