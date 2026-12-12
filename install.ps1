# Installs or updates the Whatsgate service for the current Windows user. No administrator rights needed.
# Whatsgate Lite: run this alone; it adds an app window (Edge or Chrome) to the Start menu.
# Whatsgate Desktop runs it with -NoShortcuts and is the app window itself.
param([string]$InstallDir = "$env:LOCALAPPDATA\Whatsgate", [switch]$NoLaunch, [switch]$NoShortcuts)
$ErrorActionPreference = 'Stop'
$taskName = 'Whatsgate'
$source = $PSScriptRoot

function Find-Node {
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if (-not $command) { return $null }
    $version = [version]((& $command.Source --version).TrimStart('v'))
    if ($version -lt [version]'22.5.0') { return $null }
    return $command.Source
}

Write-Host 'Installing Whatsgate...'
$node = Find-Node
if (-not $node) {
    Write-Host 'Node.js 22.5 or newer is needed. Installing Node.js LTS with winget...'
    winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $node = Find-Node
    if (-not $node) { throw 'Node.js 22.5 or newer could not be installed. Install it from https://nodejs.org and run this again.' }
}
$npm = Join-Path (Split-Path $node) 'npm.cmd'
if (-not (Test-Path $npm)) { $npm = (Get-Command npm.cmd).Source }
$browser = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $browser) { throw 'Microsoft Edge or Google Chrome is required.' }

if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName $taskName | Out-Null
    Stop-ScheduledTask -TaskName $taskName
    Start-Sleep -Seconds 3
}
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$files = 'package.json', 'package-lock.json', 'install.ps1', 'uninstall.ps1', 'LICENSE', 'README.md'
if ((Resolve-Path $source).Path -ne (Resolve-Path $InstallDir).Path) {
    foreach ($file in $files) { Copy-Item -LiteralPath (Join-Path $source $file) -Destination $InstallDir -Force }
    foreach ($folder in 'src', 'web') {
        Remove-Item -Recurse -Force -LiteralPath (Join-Path $InstallDir $folder) -ErrorAction SilentlyContinue
        Copy-Item -Recurse -LiteralPath (Join-Path $source $folder) -Destination $InstallDir -Force
    }
    # Files of version 1 lived in the top folder.
    foreach ($old in 'accounts.mjs', 'bridge.mjs', 'common.mjs', 'config.mjs', 'connect.mjs', 'mcp.mjs', 'notify.mjs', 'operations.mjs', 'timing.mjs', 'verify.mjs', 'owner.html', 'owner.js', 'owner.css', 'skill-template.md') {
        Remove-Item -LiteralPath (Join-Path $InstallDir $old) -ErrorAction SilentlyContinue
    }
}

Write-Host 'Installing dependencies (uses your installed Edge or Chrome, no browser download)...'
$env:PUPPETEER_SKIP_DOWNLOAD = 'true'
Push-Location $InstallDir
try {
    & $npm ci --omit=dev --no-audit --no-fund --loglevel=error
    if ($LASTEXITCODE -ne 0) { throw 'npm could not install the dependencies.' }
} finally { Pop-Location }

# A hidden console host runs the service at sign-in; the repeating trigger restarts it if it stops.
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" `
    -Argument "--headless `"$node`" --no-warnings `"$InstallDir\src\server.mjs`" --exit-with-parent" -WorkingDirectory $InstallDir
$logon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$repeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $logon, $repeat -Settings $settings -Principal $principal `
    -Description 'Whatsgate: local WhatsApp bridge for AI apps' -Force | Out-Null
Enable-ScheduledTask -TaskName $taskName | Out-Null
Start-ScheduledTask -TaskName $taskName

$keyFile = Join-Path $InstallDir 'state\owner-key'
for ($i = 0; -not (Test-Path -LiteralPath $keyFile) -and $i -lt 40; $i++) { Start-Sleep -Milliseconds 500 }
if (-not (Test-Path -LiteralPath $keyFile)) { throw "Whatsgate did not start. See $InstallDir\state\service.log" }
$key = (Get-Content -LiteralPath $keyFile -Raw).Trim()

if ($NoShortcuts) {
    Write-Host "The Whatsgate service is installed in $InstallDir and starts when you sign in."
    return
}
# Lite: the app is an Edge or Chrome app window with its own profile and icon, signed in with this PC's key.
$port = if ($env:WHATSGATE_PORT) { $env:WHATSGATE_PORT } else { '48731' }
$windowData = Join-Path $InstallDir 'state\app-window'
$shell = New-Object -ComObject WScript.Shell
$places = @(
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'Whatsgate.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Whatsgate.lnk')
)
foreach ($place in $places) {
    $link = $shell.CreateShortcut($place)
    $link.TargetPath = $browser
    $link.Arguments = "--app=http://127.0.0.1:$port/#key=$key --user-data-dir=`"$windowData`" --no-first-run --window-size=1180,860"
    $link.IconLocation = "$InstallDir\web\icon.ico,0"
    $link.Description = 'WhatsApp accounts, AI permissions and blocklist'
    $link.WorkingDirectory = $InstallDir
    $link.Save()
}
Write-Host "Whatsgate is installed in $InstallDir and starts when you sign in."
Write-Host 'Open it from the Start menu, add your WhatsApp accounts, then use Connect AI.'
if (-not $NoLaunch) { Start-Process -FilePath $places[0] }
