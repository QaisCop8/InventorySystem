@echo off
rem ============================================================================
rem  Noon ERP - standalone database backup (management DB + all company DBs)
rem
rem  Keep this file and backup-db.ps1 in the app's scripts folder (the app folder holds .env.local).
rem
rem  Run now:            scripts\backup-db.bat
rem  Other folder/days:  scripts\backup-db.bat D:\ERP-Backups 30
rem  Schedule daily:     scripts\backup-db.bat install 02:00 D:\ERP-Backups 30   (run as Administrator)
rem  Remove schedule:    scripts\backup-db.bat uninstall
rem
rem  Defaults: backups go to <app>\backups, kept 14 days. Log: <backups>\backup.log
rem ============================================================================
setlocal
set "SCRIPT_DIR=%~dp0"
set "TASK_NAME=NoonERP Database Backup"

if /I "%~1"=="install" goto :install
if /I "%~1"=="uninstall" goto :uninstall

set "BACKUP_DIR=%~1"
set "KEEP_DAYS=%~2"
if "%KEEP_DAYS%"=="" set "KEEP_DAYS=14"
if "%BACKUP_DIR%"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%backup-db.ps1" -KeepDays %KEEP_DAYS%
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%backup-db.ps1" -BackupDir "%BACKUP_DIR%" -KeepDays %KEEP_DAYS%
)
exit /b %ERRORLEVEL%

:install
set "AT=%~2"
if "%AT%"=="" set "AT=02:00"
set "ARGS="
if not "%~3"=="" set "ARGS= \"%~3\""
if not "%~4"=="" set "ARGS=%ARGS% %~4"
rem SYSTEM account: runs without a logged-in user and can decrypt DPAPI LocalMachine secrets
schtasks /Create /F /TN "%TASK_NAME%" /SC DAILY /ST %AT% /RU SYSTEM /RL HIGHEST /TR "\"%~f0\"%ARGS%"
if errorlevel 1 (
  echo Failed to create the scheduled task. Run this as Administrator.
  exit /b 1
)
echo Scheduled "%TASK_NAME%" daily at %AT%.
exit /b 0

:uninstall
schtasks /Delete /F /TN "%TASK_NAME%"
exit /b %ERRORLEVEL%
