@echo off
echo Stopping Docker container...

echo Stopping bot container...
docker stop data-portal-bot 2>nul

echo Removing container...
docker rm data-portal-bot 2>nul

echo Container stopped and removed.
echo Your remote database data is preserved.
pause