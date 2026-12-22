$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $elevatedArgumentLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
    Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $elevatedArgumentLine
    exit
}
$ErrorActionPreference = 'Stop'
Write-Host 'KAPIBARA CEIBO LIVE - Desinstalar plugin SCS' -ForegroundColor Cyan
$gamePath = (Read-Host 'Pegá la carpeta principal de Euro Truck Simulator 2').Trim().Trim([char]34)
$pluginDir = Join-Path $gamePath 'bin\win_x64\plugins'
$destination = Join-Path $pluginDir 'scs-telemetry.dll'
if (-not (Test-Path $destination)) {
    Write-Host 'No encontré scs-telemetry.dll. No había nada para quitar.' -ForegroundColor Yellow
    Read-Host 'ENTER para cerrar'; exit 0
}
$backups = @(Get-ChildItem -Path $pluginDir -File -Filter 'scs-telemetry.dll.backup-*' | Sort-Object LastWriteTime -Descending)
if ($backups.Count -gt 0) {
    Remove-Item $destination -Force
    Copy-Item $backups[0].FullName $destination -Force
    Write-Host "Se restauró el respaldo: $($backups[0].Name)" -ForegroundColor Green
} else {
    Remove-Item $destination -Force
    Write-Host 'Se quitó scs-telemetry.dll. No había respaldo previo.' -ForegroundColor Green
}
Read-Host 'ENTER para cerrar'
