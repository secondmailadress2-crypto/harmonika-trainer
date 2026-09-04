@echo off
setlocal
cd /d "%~dp0"
title Harmonika-Trainer

set PORT=5180
set URL=http://localhost:%PORT%

echo.
echo   Harmonika-Trainer
echo   -----------------
echo.

rem --- Steht auf dem Port schon unsere App? --------------------------------
rem     0 = ja, laeuft schon   1 = Port frei   2 = etwas Fremdes horcht dort
call :Portlage
if errorlevel 2 goto Fremd
if errorlevel 1 goto Starten

echo   Laeuft bereits. Das Fenster wird geoeffnet ...
start "" "%URL%"
timeout /t 2 /nobreak >nul
exit /b 0

:Fremd
echo   Auf Port %PORT% horcht bereits ein anderes Programm.
echo.
echo   Entweder laeuft der Harmonika-Trainer noch in einem anderen Fenster
echo   ^(dann dieses hier schliessen und dort weitermachen^), oder eine fremde
echo   Anwendung belegt den Port. In dem Fall hilft ein Neustart des Rechners.
echo.
pause
exit /b 1

:Starten
rem --- Node vorhanden? -----------------------------------------------------
where npm >nul 2>&1
if errorlevel 1 (
  echo   Node.js ist nicht installiert.
  echo.
  echo   Bitte einmalig von https://nodejs.org herunterladen ^(LTS-Version^),
  echo   installieren und diese Datei erneut doppelklicken.
  echo.
  pause
  exit /b 1
)

rem --- Beim ersten Mal: Pakete installieren --------------------------------
if not exist "node_modules\" (
  echo   Erster Start - die Pakete werden einmalig installiert.
  echo   Das dauert ein bis zwei Minuten, danach nie wieder.
  echo.
  call npm install --no-fund --no-audit
  if errorlevel 1 (
    echo.
    echo   Die Installation ist fehlgeschlagen.
    pause
    exit /b 1
  )
  echo.
)

rem --- Sind die Aufnahmen da? ----------------------------------------------
if not exist "public\samples\2-4-druck.wav" (
  echo   ACHTUNG: unter public\samples\ liegen keine Aufnahmen.
  echo   Ohne sie bleibt die App stumm - Anleitung steht in der README.
  echo.
)

rem --- Browser oeffnen, sobald der Server wirklich antwortet ---------------
start "" /b powershell -NoProfile -WindowStyle Hidden -Command ^
 "for($i=0;$i -lt 90;$i++){ try{ $r=Invoke-WebRequest '%URL%' -TimeoutSec 2 -UseBasicParsing; if($r.Content -match 'Harmonika-Trainer'){ Start-Process '%URL%'; break } } catch {} ; Start-Sleep -Milliseconds 500 }"

echo   Server startet. Der Browser geht gleich von selbst auf.
echo.
echo   Adresse:  %URL%
echo.
echo   Dieses Fenster bitte offen lassen - es IST der Server.
echo   Zum Beenden das Fenster schliessen oder Strg+C druecken.
echo.

call npm run dev

echo.
echo   Server beendet.
timeout /t 3 /nobreak >nul
exit /b 0

rem -------------------------------------------------------------------------
rem Nicht nur "horcht da wer", sondern "ist das unsere App". Sonst schickt
rem die Startdatei den Browser auf eine fremde oder tote Seite.
:Portlage
powershell -NoProfile -Command ^
 "try{ $r=Invoke-WebRequest 'http://localhost:%PORT%' -TimeoutSec 2 -UseBasicParsing; if($r.Content -match 'Harmonika-Trainer'){exit 0}else{exit 2} }catch{ try{ (New-Object Net.Sockets.TcpClient('127.0.0.1',%PORT%)).Close(); exit 2 }catch{ exit 1 } }" >nul 2>&1
exit /b %errorlevel%
