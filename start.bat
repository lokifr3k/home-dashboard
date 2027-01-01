@echo off
setlocal
cd /d "%~dp0"
title Home dashboard

if exist ".venv\ready.txt" goto run

set "PY="
py -3 --version >nul 2>&1 && set "PY=py -3"
if not defined PY python --version >nul 2>&1 && set "PY=python"
if not defined PY goto nopython

%PY% -c "import sys; sys.exit(sys.version_info < (3, 11))"
if errorlevel 1 goto nopython

echo First run: setting up. This takes about a minute and needs the internet.
%PY% -m venv .venv
if errorlevel 1 goto failed
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 goto failed
echo ok> ".venv\ready.txt"

:run
".venv\Scripts\python.exe" run.py --open %*
pause
exit /b

:nopython
echo Python 3.11 or newer was not found.
echo Install it from https://www.python.org/downloads/windows/ and then run this file again.
pause
exit /b 1

:failed
echo Setup did not finish. The message above says why.
pause
exit /b 1
