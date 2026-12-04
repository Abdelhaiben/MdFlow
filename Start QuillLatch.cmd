@echo off
setlocal
cd /d "%~dp0"
if exist "%~dp0runtime\python\python.exe" goto portable
where python >nul 2>nul
if errorlevel 1 (
  echo Python is required to start QuillLatch.
  pause
  exit /b 1
)
python -B "%~dp0app\app.py" %*
goto done

:portable
"%~dp0runtime\python\python.exe" -B "%~dp0app.py" %*

:done
set "MDWORD_EXIT=%ERRORLEVEL%"
if not "%MDWORD_EXIT%"=="0" pause
exit /b %MDWORD_EXIT%
