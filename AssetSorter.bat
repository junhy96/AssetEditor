@echo off
rem Asset Sorter - double-click to start. Only the tool window opens (no black window).
rem The tool stops when you close its window. For a log window instead: AssetSorter.bat --console
chcp 65001 >nul
cd /d "%~dp0"
if /i "%~1"=="--console" goto console

where pyw >nul 2>nul
if not errorlevel 1 (
  start "" pyw -3 "%~dp0app\server.py" %*
  exit /b 0
)
where pythonw >nul 2>nul
if not errorlevel 1 (
  start "" pythonw "%~dp0app\server.py" %*
  exit /b 0
)

:console
where py >nul 2>nul
if not errorlevel 1 goto run_py
where python >nul 2>nul
if not errorlevel 1 goto run_python
echo.
echo [!] Python is not installed. Install it from https://www.python.org/downloads/
echo     (Python 3.9 or newer, check "Add python.exe to PATH")
echo.
pause
exit /b 1

:run_py
py -3 "%~dp0app\server.py"
goto end

:run_python
python "%~dp0app\server.py"

:end
if errorlevel 1 pause
