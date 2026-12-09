@echo off
setlocal
cd /d "%~dp0"
title Teste de carga CIN Digital - 2) executar carga

:menu
cls
echo.
echo ================================================================
echo  2) EXECUTAR CARGA  (homologacao - HML)
echo     Antes: 1-preparar-e-validar.bat com o token-broker aberto.
echo     Combine data e horario com a ATI antes de cada carga.
echo ================================================================
echo.
echo   PELA API (volume da janela 08h-12h)
echo   [1] Pico: hora de pico 40/min + rajada 80/min    ~1 h    ~2.500 envios
echo   [2] Janela 08h-12h completa                      ~4 h    ~8.000 envios
echo   [3] Spike: salto subito de demanda               ~17 min ~1.300 envios
echo   [4] Carga media (33/min)                         ~36 min ~1.100 envios
echo   [5] Estresse: degraus ate a ruptura (SO COM AVAL DA ATI)  ~46 min
echo.
echo   PELO NAVEGADOR (o que o cidadao ve na tela; cookies em config\cookies)
echo   [6] Preparar as contas (leva cada conta ate a etapa da certidao)
echo   [7] Jornada: 1 navegador por conta, 1 envio de cada tipo de certidao
echo.
echo   [0] Sair
echo.
choice /c 12345670 /n /m "Escolha uma opcao: "
set OP=%errorlevel%
if %OP%==8 exit /b 0
if %OP%==1 set CMD=pico
if %OP%==2 set CMD=janela
if %OP%==3 set CMD=spike
if %OP%==4 set CMD=media
if %OP%==5 goto :estresse
if %OP%==6 set CMD=navegador --priming
if %OP%==7 goto :jornada
goto :rodar

:estresse
echo.
echo O estresse sobe a carga ate o servico quebrar e PODE DERRUBAR A HML.
choice /c SN /m "A ATI autorizou e esta acompanhando o OpenShift agora"
if errorlevel 2 goto :menu
set CMD=estresse
goto :rodar

:jornada
set /p CONTAS="Quantas contas com cookies em config\cookies (conta_001.json...)? [1]: "
if "%CONTAS%"=="" set CONTAS=1
set CMD=navegador --contas %CONTAS%
goto :rodar

:rodar
echo.
echo ^> node executar.mjs %CMD%
echo   (Ctrl+C interrompe com seguranca; o resumo da execucao e gravado mesmo assim)
echo.
call node executar.mjs %CMD%
echo.
echo Atualizando o relatorio executivo (HTML + PDF) com todas as execucoes...
call node executar.mjs relatorio --pdf
echo.
choice /c SN /m "Rodar outro cenario"
if errorlevel 2 exit /b 0
goto :menu
