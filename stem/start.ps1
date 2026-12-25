# Runs the whole app on this PC, for trying it out and for development. Press Ctrl+C to stop.
# The real set-up, with the NAS, is in docs/setup-nas.md.
param(
    [string]$Data = 'E:\practice-player-preview',
    [int]$Port = 8430,
    # Bring in the songs of the old single-PC app, once.
    [string]$OldLibrary,
    [switch]$NoWorker,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
foreach ($tool in 'uv', 'npm') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "'$tool' isn't installed. See README.md." }
}

Write-Host 'Checking the Python packages. The first time downloads about 3 GB.'
uv sync --quiet --extra worker
if ($LASTEXITCODE) { throw 'Installing the Python packages failed.' }
if (-not (Test-Path 'web\node_modules')) { npm --prefix web ci; if ($LASTEXITCODE) { throw 'Installing the web packages failed.' } }
npm --prefix web run build
if ($LASTEXITCODE) { throw 'Building the web app failed.' }

$python = "$PSScriptRoot\.venv\Scripts\python.exe"
$env:STEMAPP_DATA = "$Data\nas"
$env:STEMAPP_WEB = "$PSScriptRoot\web\dist"
$env:STEMAPP_PORT = $Port
$env:STEMAPP_APP_PORT = $Port + 1
$env:STEMAPP_ADDRESS = "http://localhost:$Port"
$env:STEMAPP_NAS = $env:STEMAPP_ADDRESS
$env:STEMAPP_WORK = "$Data\worker"
New-Item -ItemType Directory -Force "$Data\worker" | Out-Null
$key = "$Data\worker\key.txt"
if (-not (Test-Path $key)) { & $python -m stemapp.nas new-worker-key | Set-Content $key }
if ($OldLibrary) {
    & $python -m stemapp.worker.export $OldLibrary "$Data\nas\import"
    if ($LASTEXITCODE) { throw 'Packing the old songs failed.' }
}

$worker = $null
try {
    if (-not $NoWorker) {
        $worker = Start-Process $python '-m', 'stemapp.worker' -WindowStyle Hidden -PassThru
    }
    if (-not $NoBrowser) {
        $null = Start-ThreadJob {
            foreach ($try in 1..60) {
                try { $null = Invoke-WebRequest "http://127.0.0.1:$using:Port/api/health" -TimeoutSec 2; Start-Process "http://localhost:$using:Port"; return }
                catch { Start-Sleep -Milliseconds 500 }
            }
        }
    }
    & $python -m stemapp.nas
} finally {
    if ($worker -and -not $worker.HasExited) { taskkill /T /F /PID $worker.Id | Out-Null }
}
