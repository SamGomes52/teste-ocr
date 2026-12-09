@echo off
setlocal
cd /d "%~dp0"
title Teste de carga CIN Digital - 3) relatorio executivo
echo.
echo ================================================================
echo  3) RELATORIO EXECUTIVO  (junta todas as execucoes de relatorios\)
echo     Autoria, equipe, metricas do OpenShift e achados manuais:
echo     config\relatorio.json (copie de config\relatorio.exemplo.json)
echo ================================================================
echo.
call node executar.mjs relatorio --pdf %*
if errorlevel 1 (echo. & echo [ERRO] Nao foi possivel gerar o relatorio. Veja a mensagem acima. & pause & exit /b 1)
if exist relatorios\RELATORIO-EXECUTIVO.pdf (
  start "" relatorios\RELATORIO-EXECUTIVO.pdf
) else (
  start "" relatorios\RELATORIO-EXECUTIVO.html
)
pause
