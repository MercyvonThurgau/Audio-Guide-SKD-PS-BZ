@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0"

set "PORT=8000"
set "URL=http://127.0.0.1:%PORT%"

echo ============================================================
echo   SKD Audio-Guide – Lokaler Testserver
echo   Antike Frauenbilder zwischen Macht, Opfer und Mythos
echo ============================================================
echo.
echo Starte lokalen Webserver unter %URL% ...
echo Browser wird automatisch geoeffnet.
echo Tipp: Im Browser F12 druecken und Smartphone-Ansicht aktivieren.
echo Zum Beenden einfach dieses Fenster schliessen (oder Strg+C).
echo.

REM Browser mit kleiner Verzoegerung im Hintergrund oeffnen
start /b "" cmd /c "timeout /t 1 /nobreak >nul & start "" "%URL%""

where python >nul 2>&1
if %ERRORLEVEL%==0 (
  python -m http.server %PORT% --bind 127.0.0.1
  goto :end
)

where py >nul 2>&1
if %ERRORLEVEL%==0 (
  py -m http.server %PORT% --bind 127.0.0.1
  goto :end
)

echo Python wurde nicht gefunden – starte integrierten Windows-PowerShell-Server...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Get-Location).Path; " ^
  "$listener = New-Object System.Net.HttpListener; " ^
  "$listener.Prefixes.Add('http://127.0.0.1:%PORT%/'); " ^
  "$listener.Start(); " ^
  "$mime = @{'.html'='text/html; charset=utf-8';'.css'='text/css; charset=utf-8';'.js'='application/javascript; charset=utf-8';'.json'='application/json; charset=utf-8';'.svg'='image/svg+xml';'.png'='image/png';'.jpg'='image/jpeg';'.jpeg'='image/jpeg';'.webp'='image/webp';'.mp3'='audio/mpeg'}; " ^
  "Write-Host 'PowerShell-Server laeuft unter http://127.0.0.1:%PORT%/'; " ^
  "try { while ($listener.IsListening) { " ^
    "$ctx = $listener.GetContext(); " ^
    "$rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/')); " ^
    "if ([string]::IsNullOrWhiteSpace($rel)) { $rel = 'index.html' }; " ^
    "$file = Join-Path $root $rel; " ^
    "if (Test-Path $file -PathType Leaf) { " ^
      "$ext = [IO.Path]::GetExtension($file).ToLower(); " ^
      "$ctx.Response.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }; " ^
      "$bytes = [IO.File]::ReadAllBytes($file); " ^
      "$ctx.Response.ContentLength64 = $bytes.Length; " ^
      "$ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length); " ^
    "} else { $ctx.Response.StatusCode = 404 }; " ^
    "$ctx.Response.Close(); " ^
  "} } finally { $listener.Stop() }"

:end
popd
endlocal
