# Collects what the NAS and the PC need to update themselves, from the last commit. See docs/deployment.md.
# Holds no keys, and nothing that isn't committed.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$OutputDirectory = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
$repo = Split-Path $PSScriptRoot
$commit = git -C $repo rev-parse HEAD
if ($LASTEXITCODE) { throw 'This needs the Git repository.' }
$target = Join-Path $OutputDirectory "practice-player-$($commit.Substring(0, 12))"
if (Test-Path -LiteralPath $target) {
    Write-Host "$target is already there. Nothing was changed."
    return
}
$parts = @{
    nas = 'deploy/compose.yaml', 'deploy/nginx/nginx.conf', 'deploy/download.py', 'deploy/incidents.py', 'deploy/release.py',
          'deploy/dsm'
    pc  = 'deploy/install-worker.ps1', 'deploy/download.py', 'deploy/incidents.py', 'deploy/release.py', 'deploy/windows'
}
$work = Join-Path $OutputDirectory ".new-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Force $work | Out-Null
try {
    foreach ($part in $parts.Keys) {
        # The NAS can't run a script with Windows line endings.
        git -C $repo -c core.autocrlf=false -c core.eol=lf archive --format=zip -o "$work/$part.zip" $commit -- $parts[$part]
        if ($LASTEXITCODE) { throw "Collecting the files for $part failed." }
        Expand-Archive "$work/$part.zip" "$work/$part"
        Remove-Item "$work/$part.zip"
        Set-Content "$work/$part/version.txt" $commit
    }
    Move-Item "$work/nas/deploy/dsm/settings.example.env" "$work/nas/settings.example.env"
    Move-Item $work $target
} finally {
    if (Test-Path -LiteralPath $work) { Remove-Item -Recurse -Force $work }
}
Write-Host "Ready in $target. The next steps are in docs/deployment.md."
