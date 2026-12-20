# Freqtrade bot + panel + cloudflare tunnel tek komutla baslatici
# Kullanim: powershell -ExecutionPolicy Bypass -File .\start_all.ps1
$ErrorActionPreference = "Continue"
$ROOT = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ROOT

Write-Host "==> freqtrade bot baslatiliyor (dry-run, TrendHoldStrategy 4h)..." -ForegroundColor Cyan
$bot = Start-Process -FilePath "$ROOT\.venv\Scripts\freqtrade.exe" `
  -ArgumentList "trade --config user_data/config.json" `
  -WorkingDirectory $ROOT -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput "$ROOT\logs\bot.out.log" -RedirectStandardError "$ROOT\logs\bot.err.log"

Start-Sleep -Seconds 15

Write-Host "==> webui server baslatiliyor (:8081)..." -ForegroundColor Cyan
$webui = Start-Process -FilePath "$ROOT\.venv\Scripts\python.exe" `
  -ArgumentList "webui/server.py" `
  -WorkingDirectory $ROOT -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput "$ROOT\logs\webui.out.log" -RedirectStandardError "$ROOT\logs\webui.err.log"

Write-Host "==> cloudflared tunnel baslatiliyor..." -ForegroundColor Cyan
$cfLog = "$ROOT\logs\cloudflared.log"
$cf = Start-Process -FilePath "$ROOT\webui\cloudflared.exe" `
  -ArgumentList "tunnel --url http://localhost:8081 --protocol http2" `
  -WorkingDirectory "$ROOT\webui" -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput $cfLog -RedirectStandardError $cfLog

# trycloudflare URL'sini logdan yakala (max 60 sn)
$tunnelUrl = $null
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Path $cfLog) {
    $m = Select-String -Path $cfLog -Pattern "https://[a-z0-9-]+\.trycloudflare\.com" | Select-Object -First 1
    if ($m) { $tunnelUrl = $m.Matches[0].Value; break }
  }
  if ($cf.HasExited) { break }
}

if (-not $tunnelUrl) {
  Write-Host "HATA: tunnel URL alinamadi. logs\cloudflared.log dosyasina bak." -ForegroundColor Red
  exit 1
}
Write-Host "Tunnel: $tunnelUrl" -ForegroundColor Green

# wrangler.toml icindeki UPSTREAM'i guncelle
$toml = "$ROOT\worker\wrangler.toml"
(Get-Content $toml -Raw) -replace 'UPSTREAM = "https://[^"]+"', "UPSTREAM = `"$tunnelUrl`"" | Set-Content $toml -NoNewline

Write-Host "==> worker deploy ediliyor..." -ForegroundColor Cyan
Push-Location "$ROOT\worker"
npx wrangler deploy
Pop-Location

Write-Host ""
Write-Host "Tamam! Bot PID=$($bot.Id), WebUI PID=$($webui.Id), Tunnel PID=$($cf.Id)" -ForegroundColor Green
Write-Host "Panel: https://freqtrade-panel.cesgts2002.workers.dev" -ForegroundColor Green
Write-Host "Bu pencereyi kapatma — process'ler bagimsiz calisir ama reboot sonrasi tekrar calistir." -ForegroundColor Yellow
