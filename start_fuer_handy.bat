@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0"

set "PORT=8000"

REM Lokale WLAN/LAN-IP-Adresse automatisch ermitteln
for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "$r = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric, InterfaceMetric | Select-Object -First 1; if ($r) { (Get-NetIPAddress -InterfaceIndex $r.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1).IPAddress }"`) do set "LOCAL_IP=%%i"

echo ============================================================
echo   SKD Audio-Guide – Test im eigenen WLAN (Handy + PC)
echo ============================================================
echo.
if defined LOCAL_IP (
  echo 1. Verbinde dein Handy mit demselben WLAN wie diesen PC.
  echo 2. Oeffne am Handy im Browser diese Adresse:
  echo.
  echo      http://%LOCAL_IP%:%PORT%
  echo.
) else (
  echo Lokale IP konnte nicht automatisch ermittelt werden.
  echo Tipp: In PowerShell "ipconfig" ausfuehren und IPv4-Adresse
  echo mit :%PORT% am Handy oeffnen.
  echo.
)
echo Hinweis: Falls die Windows-Firewall einmal nachfragt,
echo          Zugriff fuer "Privates Netzwerk" erlauben.
echo Hinweis: Fuer den echten Offline-Modus im Museum (HTTPS)
echo          spaeter ueber GitHub Pages oeffnen.
echo.
echo Zum Beenden einfach dieses Fenster schliessen (oder Strg+C).
echo ============================================================
echo.

where python >nul 2>&1
if %ERRORLEVEL%==0 (
  python -m http.server %PORT% --bind 0.0.0.0
  goto :end
)

where py >nul 2>&1
if %ERRORLEVEL%==0 (
  py -m http.server %PORT% --bind 0.0.0.0
  goto :end
)

echo Python wurde nicht gefunden. Bitte Python installieren oder
echo die App ueber GitHub Pages auf dem Handy oeffnen.
pause

:end
popd
endlocal
