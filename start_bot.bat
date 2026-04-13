@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".env" (
  echo [ОШИБКА] Не найден файл .env
  echo Скопируй .env.example в .env и вставь токен бота.
  pause
  exit /b 1
)

echo Запуск Telegram-бота...
call npm run bot

echo.
echo Бот остановлен. Нажми любую кнопку, чтобы закрыть окно.
pause >nul
