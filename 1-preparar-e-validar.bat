@echo off
setlocal
cd /d "%~dp0"
title Teste de carga CIN Digital - 1) preparar e validar
echo.
echo ================================================================
echo  1) PREPARAR E VALIDAR  (homologacao - HML)
echo     confere o token, abre o token-broker, faz 1 envio (preflight)
echo     e depois o smoke (1 envio de cada tipo de certidao)
echo ================================================================
echo.

where node >nul 2>nul || (echo [ERRO] Node.js nao encontrado. Instale: winget install OpenJS.NodeJS.LTS & pause & exit /b 1)
where k6 >nul 2>nul || (echo [ERRO] k6 nao encontrado. Instale: winget install k6 --source winget & pause & exit /b 1)

if not exist config\ambiente.env copy /y config\ambiente.exemplo.env config\ambiente.env >nul
if not exist config\usuarios.json copy /y config\usuarios.exemplo.json config\usuarios.json >nul

findstr /c:"<host-do-sso>" config\ambiente.env >nul && goto :falta_config
findstr /c:"COLE_AQUI_O_REFRESH_TOKEN" config\usuarios.json >nul && goto :falta_config

echo [1/5] Conferindo se o token de cada usuario renova fora do navegador...
call node executar.mjs broker --verificar
if errorlevel 1 (
  echo.
  echo [ERRO] O token nao renovou. Causas comuns: sessao expirada, clicou em "Sair",
  echo        ou o refresh_token foi copiado errado. Refaca o login gov.br e cole um novo
  echo        refresh_token em config\usuarios.json ^(README, secao 3^).
  pause & exit /b 1
)

echo.
echo [2/5] Abrindo o token-broker em outra janela (DEIXE ELA ABERTA durante os testes)...
start "token-broker - NAO FECHE" cmd /k node executar.mjs broker
timeout /t 4 /nobreak >nul

echo.
echo [3/5] Atualizando a lista da massa de teste (massa\manifest.json)...
call node executar.mjs manifest
if errorlevel 1 (echo [ERRO] Falha ao montar a massa. & pause & exit /b 1)

echo.
echo [4/5] Preflight: confere o contrato e faz 1 envio de certidao ficticia...
call node executar.mjs preflight
echo.
choice /c SN /m "O preflight terminou sem erro. Seguir para o smoke (cerca de 13 envios)"
if errorlevel 2 (echo Parado antes do smoke. & pause & exit /b 0)

echo.
echo [5/5] Smoke: 1 envio de cada tipo de certidao, um por vez...
call node executar.mjs smoke

echo.
echo ================================================================
echo  Pronto. Veja o resumo acima. Para a carga, rode: 2-executar-carga.bat
echo  (o token-broker precisa continuar aberto na outra janela)
echo ================================================================
pause
exit /b 0

:falta_config
echo [PENDENTE] Preencha a configuracao antes de rodar:
echo   - config\ambiente.env : SSO_TOKEN_URL e SSO_CLIENT_ID
echo   - config\usuarios.json: solicitacao_id e refresh_token de cada usuario
echo   Passo a passo: README.md, secao 3 (Login gov.br).
start "" notepad config\ambiente.env
start "" notepad config\usuarios.json
pause
exit /b 1
