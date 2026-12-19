@echo off
REM O Melhor Preço — iniciar o robô no Windows
REM Clique duas vezes neste arquivo. Deixe a janela aberta.
cd /d "%~dp0"
REM Chrome baixado pelo Puppeteer (versão 159). Sem isso o robô não
REM acha o Chrome e falha com "Could not find Chrome".
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "PUPPETEER_EXECUTABLE_PATH=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined PUPPETEER_EXECUTABLE_PATH set PUPPETEER_EXECUTABLE_PATH=%USERPROFILE%\.cache\puppeteer\chrome\win64-159.0.8154.59\chrome-win64\chrome.exe
echo Iniciando o robô de promoções O Melhor Preço...
echo Se for a primeira vez, escaneie o QR Code com o seu WhatsApp.
REM Janela visivel: no modo escondido o Mercado Livre pede etapa de seguranca.
set SCRAPER_HEADED=1
npm start
pause
