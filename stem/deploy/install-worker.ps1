[CmdletBinding()]
param([string]$Nas, [switch]$AtLogon, [switch]$Restart, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$name = "StemApp Worker $($identity.User.Value)"
# An older launcher would otherwise carry on. A song in progress continues after the next start.
$root = Join-Path $env:LOCALAPPDATA 'stemapp-worker'
Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
# The worker reads its key and the address only when it starts, so it mustn't outlive its launcher.
Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith("$root\versions\", 'OrdinalIgnoreCase') } | Stop-Process -Force
if ($Restart) {
    Start-ScheduledTask -TaskName $name
    return
}
if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    return
}
if ($Nas -notmatch '^https://[^/\s@?#]+/?$' -and $Nas -notmatch '^http://(localhost|127\.0\.0\.1)(:\d+)?/?$') {
    throw 'Specify -Nas with the HTTPS origin of the NAS.'
}
$deploy = Join-Path $root 'deploy'
New-Item -ItemType Directory -Force -Path $root | Out-Null
$acl = Get-Acl -LiteralPath $root
$acl.SetAccessRuleProtection($true, $false)
foreach ($rule in $acl.Access) { $acl.RemoveAccessRuleAll($rule) }
foreach ($sid in @($identity.User, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
}
Set-Acl -LiteralPath $root -AclObject $acl
New-Item -ItemType Directory -Force -Path (Join-Path $deploy 'windows') | Out-Null
foreach ($file in @('download.py', 'release.py', 'incidents.py', 'windows\launcher.py')) {
    $source = Join-Path $PSScriptRoot $file
    if (Test-Path -LiteralPath $source) {
        Copy-Item -LiteralPath $source -Destination (Join-Path $deploy $file) -Force
    }
}
[IO.File]::WriteAllText((Join-Path $root 'nas.txt'), $Nas)
foreach ($secret in @('key.txt', 'github.txt', 'report.txt')) {
    if (-not (Test-Path -LiteralPath (Join-Path $root $secret))) {
        throw "Save the worker key in $root\key.txt, the reporting key in $root\report.txt and the release token in $root\github.txt and rerun."
    }
}
$python = uv python find --system 3.12
if ($LASTEXITCODE -ne 0) { throw 'Install Python 3.12 with uv python install 3.12.' }
$action = New-ScheduledTaskAction -Execute $python -Argument '-E -s -m deploy.windows.launcher' -WorkingDirectory $root
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
if ($AtLogon) {
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
    $principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force
} else {
    $credential = Get-Credential -UserName $identity.Name -Message 'Account for startup before sign-in'
    if ($credential.UserName -ne $identity.Name) { throw 'Use the installing account.' }
    Register-ScheduledTask -TaskName $name -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Settings $settings -User $identity.Name -Password $credential.GetNetworkCredential().Password -Force
}
Start-ScheduledTask -TaskName $name
