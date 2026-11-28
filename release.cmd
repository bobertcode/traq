@echo off
rem Runs scripts\release.ps1 (Windows blocks .ps1 files when started directly)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\release.ps1" %*
