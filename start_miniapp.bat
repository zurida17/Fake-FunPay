@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".env" (
  echo [ОШИБКА] Не найден файл .env
  echo Скопируй .env.example в .env и заполни переменные.
  pause
  exit /b 1
)

echo Запуск Mini App сервера...
call npm start

echo.
echo Сервер остановлен. Нажми любую кнопку, чтобы закрыть окно.
pause >nul
