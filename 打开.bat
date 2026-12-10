@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 声声入画（关掉这个窗口就停）
python server.py %* --open
if errorlevel 1 pause
