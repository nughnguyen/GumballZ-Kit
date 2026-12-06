@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Dang day GumballZ Kit len GitHub (nughnguyen/GumballZ-Kit)...
git init
git remote remove origin 2>nul
git remote add origin https://github.com/nughnguyen/GumballZ-Kit.git
git add -A
git commit -m "GumballZ Kit - sync upstream Bean Yourself to 9cc0dde"
git branch -M main
git push -u origin main --force
echo.
echo Xong. Mo https://github.com/nughnguyen/GumballZ-Kit de kiem tra.
pause
