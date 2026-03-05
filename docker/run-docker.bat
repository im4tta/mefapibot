@echo off
echo Setting up Docker container for data-portal-bot (using remote database)...

REM Navigate to project root
cd /d "%~dp0\.."

REM Check if .env file exists
if not exist .env (
    echo Creating .env file from template...
    copy .env.docker .env
    echo Please edit .env file with your actual bot token and database URL before continuing.
    pause
)

echo Creating Docker network...
docker network create bot-network 2>nul

echo Creating logs directory...
if not exist logs mkdir logs

echo Building bot image...
docker build -t data-portal-bot .

echo Starting bot container (using remote database)...
docker run -d ^
  --name data-portal-bot ^
  --network bot-network ^
  --env-file .env ^
  -e NODE_ENV=development ^
  -e PORT=3000 ^
  -v "%cd%\logs:/usr/src/app/logs" ^
  -p 3000:3000 ^
  data-portal-bot

echo Setup complete! Checking container status...
docker ps

echo.
echo To view logs, run: docker logs -f data-portal-bot
echo To stop container, run: docker stop data-portal-bot
echo Bot should be available at http://localhost:3000
echo.
echo NOTE: Using your remote database from .env file
pause