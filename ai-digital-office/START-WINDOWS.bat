@echo off
chcp 65001 >nul
title AI DIGITAL OFFICE
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js 가 설치되어 있지 않습니다.
  echo   https://nodejs.org 에서 LTS 버전^(22.13 이상^)을 설치한 뒤
  echo   이 파일을 다시 더블클릭해 주세요.
  echo.
  pause
  exit /b 1
)
node tools\launch.mjs %*
if errorlevel 1 (
  echo.
  pause
)
