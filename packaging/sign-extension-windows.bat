@echo off
rem Signs the VTOP Widget extension for your own Firefox (unlisted: nobody else sees it)
rem and opens the signed file in Firefox so you can click "Add".
rem Needs Node.js (https://nodejs.org) and free API keys from
rem https://addons.mozilla.org/developers/addon/api/key/
setlocal
cd /d "%~dp0"
where npx >nul 2>nul || (echo Node.js is not installed. Install it from https://nodejs.org and run this again. & pause & exit /b 1)
echo Get your keys at https://addons.mozilla.org/developers/addon/api/key/
set /p WEB_EXT_API_KEY=Paste "JWT issuer" (looks like user:12345678:123): 
set /p WEB_EXT_API_SECRET=Paste "JWT secret": 
call npx --yes web-ext@10 sign --source-dir extension --channel unlisted --artifacts-dir signed
if errorlevel 1 (echo. & echo Signing failed - see the message above. & pause & exit /b 1)
for %%f in (signed\*.xpi) do set XPI=%%~ff
echo.
echo Signed: %XPI%
echo Opening it in Firefox - click "Add" when Firefox asks.
start "" firefox "%XPI%" || echo Could not start Firefox: drag "%XPI%" onto a Firefox window instead.
pause
