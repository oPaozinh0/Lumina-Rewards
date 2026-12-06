@echo off
setlocal
cd /d "%~dp0"
title Microsoft Rewards - Painel de Controle

where node >nul 2>nul
if errorlevel 1 (
    echo [ERRO] Node.js nao foi encontrado no PATH. Instale o Node.js 24+ e tente novamente.
    pause
    exit /b 1
)

if not exist "dist\control-api\server.js" (
    echo Compilando projeto pela primeira vez...
    call npm run build
    if errorlevel 1 (
        echo [ERRO] Falha ao compilar o projeto.
        pause
        exit /b 1
    )
)

echo Iniciando o painel web do Microsoft Rewards...
echo Feche esta janela para encerrar o servidor.
echo.
node .\dist\control-api\server.js --ui --open
if errorlevel 1 (
    echo.
    echo [ERRO] O painel foi encerrado com erro.
    pause
)
endlocal
