# Starts the local SearXNG at http://127.0.0.1:8888 as a detached background process
# (json API: /search?q=...&format=json&categories=images). Logs: searxng.log / searxng.err.log here.
#   pwsh -File tools/searxng/start.ps1          # start (no-op if already listening)
#   pwsh -File tools/searxng/start.ps1 -Fg      # run in this console instead
# One-time install (already done on this PC):
#   git -c core.longpaths=true clone --depth 1 https://github.com/searxng/searxng.git src
#   python -m venv .venv; .venv\Scripts\python -m pip install -r src\requirements.txt
param([switch]$Fg)
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (Get-NetTCPConnection -LocalPort 8888 -State Listen -ErrorAction SilentlyContinue) { "SearXNG already running on :8888"; exit 0 }
$env:SEARXNG_SETTINGS_PATH = Join-Path $here 'settings.yml'
if (-not $env:SEARXNG_SECRET) { $env:SEARXNG_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N') }
$env:PYTHONPATH = Join-Path $here 'shim'   # Windows shim for Unix-only `pwd`
$py = Join-Path $here '.venv\Scripts\python.exe'
$src = Join-Path $here 'src'
if ($Fg) { Set-Location $src; & $py -m searx.webapp; exit }
$p = Start-Process -PassThru -WindowStyle Hidden -FilePath $py -ArgumentList '-m', 'searx.webapp' -WorkingDirectory $src `
  -RedirectStandardOutput (Join-Path $here 'searxng.log') -RedirectStandardError (Join-Path $here 'searxng.err.log')
foreach ($i in 1..40) {
  Start-Sleep -Milliseconds 500
  if (Get-NetTCPConnection -LocalPort 8888 -State Listen -ErrorAction SilentlyContinue) { "SearXNG up on http://127.0.0.1:8888 (pid $($p.Id))"; exit 0 }
  if ($p.HasExited) { "SearXNG exited — see searxng.err.log"; exit 1 }
}
"SearXNG still starting (pid $($p.Id)) — check searxng.err.log"
