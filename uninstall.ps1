# Removes Whatsgate. Pass -KeepData to keep settings and linked sessions in the state folder.
param([switch]$KeepData)
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
if (Get-ScheduledTask -TaskName 'Whatsgate' -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName 'Whatsgate'
    Unregister-ScheduledTask -TaskName 'Whatsgate' -Confirm:$false
}
Start-Sleep -Seconds 3
foreach ($place in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) {
    Remove-Item -LiteralPath (Join-Path $place 'Whatsgate.lnk') -ErrorAction SilentlyContinue
}
if (Get-Command claude -ErrorAction SilentlyContinue) { claude mcp remove whatsgate -s user 2>$null | Out-Null }
$codex = Join-Path $HOME '.codex\config.toml'
if (Test-Path $codex) {
    $text = (Get-Content -LiteralPath $codex -Raw) -replace '(?ms)^\[mcp_servers\.whatsgate\]\r?\n(?:(?!\[).*\r?\n?)*', ''
    Set-Content -LiteralPath $codex -Value $text.TrimEnd() -Encoding utf8
}
foreach ($skill in "$HOME\.claude\skills\whatsgate", "$HOME\.codex\skills\whatsgate") { Remove-Item -Recurse -Force $skill -ErrorAction SilentlyContinue }
if ($KeepData) {
    Get-ChildItem -LiteralPath $dir -Exclude 'state' | Remove-Item -Recurse -Force
} else {
    Set-Location $env:TEMP
    Remove-Item -Recurse -Force -LiteralPath $dir
}
Write-Host 'Whatsgate was removed.'
