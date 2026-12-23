param([string]$GamePath,[switch]$Silent,[string]$StatusPath)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$script:Stage = 'inicio'
$script:LogPath = if ($StatusPath) { Join-Path (Split-Path -Parent $StatusPath) 'install-debug.log' } else { Join-Path $env:TEMP 'KAPIBARA-telemetry-install.log' }
function Write-Log([string]$Message) { try { Add-Content -LiteralPath $script:LogPath -Value ("[{0}] [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'),$script:Stage,$Message) -Encoding UTF8 } catch {} }
function Write-InstallStatus([bool]$Ok,[string]$Message,[string]$DllPath='',[string]$Details='') {
  if ([string]::IsNullOrWhiteSpace($StatusPath)) { return }
  try { $folder=Split-Path -Parent $StatusPath; if($folder){New-Item -ItemType Directory -Force -Path $folder|Out-Null}; @{ok=$Ok;pending=$false;message=$Message;details=$Details;stage=$script:Stage;logPath=$script:LogPath;dllPath=$DllPath;completedAt=(Get-Date).ToString('o')}|ConvertTo-Json -Compress|Set-Content -LiteralPath $StatusPath -Encoding UTF8 } catch { Write-Log $_.Exception.Message }
}
try {
  $script:Stage='validando ETS2'; Write-Log 'Comienza instalación del motor ETS2LA.'
  if([string]::IsNullOrWhiteSpace($GamePath)){throw 'No se recibió la carpeta de ETS2.'}
  $GamePath=$GamePath.Trim().Trim([char]34)
  if(-not(Test-Path -LiteralPath (Join-Path $GamePath 'bin\win_x64\eurotrucks2.exe'))){throw "No encuentro ETS2 en $GamePath"}
  $principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if(-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){
    $qScript='"'+$PSCommandPath.Replace('"','\"')+'"'; $qGame='"'+$GamePath.Replace('"','\"')+'"'; $qStatus='"'+$StatusPath.Replace('"','\"')+'"'
    $argsLine='-NoLogo -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File '+$qScript+' -GamePath '+$qGame+' -Silent -StatusPath '+$qStatus
    $p=Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList $argsLine -Wait -PassThru
    if($p.ExitCode -ne 0){throw "El instalador elevado terminó con código $($p.ExitCode). Revisá $script:LogPath"}; exit 0
  }
  $script:Stage='descargando motor ETS2LA'
  $temp=Join-Path $env:TEMP ('KAPIBARA-ETS2LA-'+[guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Force $temp|Out-Null
  $zip=Join-Path $temp 'engine.zip'
  $url='https://github.com/transportekapibara-lab/KAPIBARA-WINDOWS/releases/download/kapibara-ets2la-engine-v1.1.2/kapibara-ets2la-engine.zip'
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
  if((Get-Item $zip).Length -lt 1000000){throw 'El motor descargado está incompleto. Primero hay que ejecutar el flujo de compilación de GitHub.'}
  $extract=Join-Path $temp 'extract'; Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
  $dll=Get-ChildItem $extract -Recurse -Filter ets2la_telemetry.dll|Select-Object -First 1
  $python=Get-ChildItem $extract -Recurse -Filter python.exe|Select-Object -First 1
  if(-not $dll -or -not $python){throw 'El paquete no contiene el plugin y el runtime Python esperados.'}
  $pluginDir=Join-Path $GamePath 'bin\win_x64\plugins'; New-Item -ItemType Directory -Force $pluginDir|Out-Null
  $dest=Join-Path $pluginDir 'ets2la_telemetry.dll'
  if(Test-Path $dest){Copy-Item $dest "$dest.backup-$(Get-Date -Format yyyyMMdd-HHmmss)" -Force}
  Copy-Item $dll.FullName $dest -Force
  $runtimeRoot=Split-Path -Parent $PSScriptRoot
  $runtimeDest=Join-Path $runtimeRoot 'telemetry-runtime'
  if(Test-Path $runtimeDest){Remove-Item $runtimeDest -Recurse -Force}
  New-Item -ItemType Directory -Force $runtimeDest|Out-Null
  $pythonRoot=Split-Path -Parent $python.FullName
  Copy-Item (Join-Path $pythonRoot '*') $runtimeDest -Recurse -Force
  if(-not(Test-Path (Join-Path $runtimeDest 'python.exe')) -or -not(Test-Path $dest)){throw 'No se pudo verificar la instalación del motor.'}
  $hash=(Get-FileHash $dest -Algorithm SHA256).Hash
  Write-Log "Plugin ETS2LA instalado. SHA256=$hash"
  Write-InstallStatus $true 'Motor ETS2LA instalado y verificado. Cerrá y volvé a abrir ETS2 para cargarlo.' $dest "Runtime Python: $runtimeDest"
  Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
  exit 0
} catch {
  $msg=$_.Exception.Message; $details="Etapa: $script:Stage. Línea: $($_.InvocationInfo.ScriptLineNumber)."
  Write-Log "ERROR: $msg $details"; Write-InstallStatus $false $msg '' $details; exit 1
}
