$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$logPath = Join-Path $PSScriptRoot 'agent.log'
function Write-AgentLog([string]$Message) { try { Add-Content -LiteralPath $logPath -Value ('[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] ' + $Message) -Encoding UTF8 } catch {} }
Write-AgentLog 'El script PowerShell comenzó a ejecutarse.'
try { $Host.UI.RawUI.WindowTitle = 'KAPIBARA LIVE - SCS Telemetry' } catch {}
try { Write-Host 'Inicio del agente KAPIBARA LIVE.' } catch {}
$configPath = Join-Path $PSScriptRoot 'config.json'
Write-AgentLog ('Buscando configuración: ' + $configPath)
trap {
    Write-AgentLog ('ERROR NO CONTROLADO: ' + $_.Exception.Message + ' | Tipo: ' + $_.Exception.GetType().FullName + ' | Línea: ' + $_.InvocationInfo.ScriptLineNumber)
    try { Write-Host ('ERROR NO CONTROLADO: ' + $_.Exception.Message) } catch {}
    break
}

Write-Host ''
Write-Host '=================================================' -ForegroundColor Cyan
Write-Host '       KAPIBARA LIVE - SCS TELEMETRY ETS2' -ForegroundColor Cyan
Write-Host '=================================================' -ForegroundColor Cyan

if (-not (Test-Path $configPath)) {
    Write-Host 'No existe config.json.' -ForegroundColor Yellow
    Write-Host 'Copiá config.json.example como config.json y pegá tu código de vinculación.'
    exit 1
}

try { $config = Get-Content -Raw -Path $configPath | ConvertFrom-Json; Write-AgentLog 'Configuración JSON leída correctamente.' }
catch {
    Write-Host ('No se pudo leer config.json: ' + $_.Exception.Message) -ForegroundColor Red
    exit 1
}

Write-AgentLog 'Validando los datos de vinculación.'
$token = [string]$config.driverToken
$apiUrl = [string]$config.kapibaraApiUrl
$interval = [int]$config.sendEverySeconds
if ($interval -lt 3) { $interval = 5 }
if ([string]::IsNullOrWhiteSpace($token) -or $token -like 'PEGAR_AQUI*') {
    Write-Host 'Falta pegar el código de vinculación en config.json.' -ForegroundColor Yellow
    exit 1
}
if ([string]::IsNullOrWhiteSpace($apiUrl)) {
    Write-Host 'Falta configurar kapibaraApiUrl.' -ForegroundColor Yellow
    exit 1
}

# Lector de memoria compartida documentada por el plugin SCS SDK.
# No lee ni modifica memoria privada del proceso del juego.
$readerSource = @'
using System;
using System.Runtime.InteropServices;

public sealed class KapiScsSharedMemoryReader : IDisposable
{
    private const uint FILE_MAP_READ = 0x0004;
    private IntPtr _mapping = IntPtr.Zero;
    private IntPtr _view = IntPtr.Zero;

    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    private static extern IntPtr OpenFileMapping(uint access, bool inherit, string name);

    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern IntPtr MapViewOfFile(IntPtr mapping, uint access, uint offsetHigh, uint offsetLow, UIntPtr bytesToMap);

    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool UnmapViewOfFile(IntPtr address);

    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool CloseHandle(IntPtr handle);

    public byte[] ReadSnapshot()
    {
        if (_mapping == IntPtr.Zero)
            _mapping = OpenFileMapping(FILE_MAP_READ, false, "Local\\SCSTelemetry");
        if (_mapping == IntPtr.Zero) return null;

        if (_view == IntPtr.Zero)
            _view = MapViewOfFile(_mapping, FILE_MAP_READ, 0, 0, UIntPtr.Zero);
        if (_view == IntPtr.Zero) return null;

        byte[] buffer = new byte[8192];
        Marshal.Copy(_view, buffer, 0, buffer.Length);
        return buffer;
    }

    public void Dispose()
    {
        if (_view != IntPtr.Zero) { UnmapViewOfFile(_view); _view = IntPtr.Zero; }
        if (_mapping != IntPtr.Zero) { CloseHandle(_mapping); _mapping = IntPtr.Zero; }
    }
}
'@

try { Add-Type -TypeDefinition $readerSource -Language CSharp -ErrorAction Stop; Write-AgentLog 'Lector de memoria SCS compilado correctamente.' }
catch {
    if (-not ([System.Management.Automation.PSTypeName]'KapiScsSharedMemoryReader').Type) {
        Write-Host ('No se pudo iniciar el lector SCS: ' + $_.Exception.Message) -ForegroundColor Red
            exit 1
    }
}

$reader = [KapiScsSharedMemoryReader]::new()
$headers = @{ Authorization = "Bearer $token" }
try {
    $validationBody = @{ validateOnly = $true } | ConvertTo-Json -Compress
    Write-AgentLog ('Validando código contra API: ' + $apiUrl)
    $validation = Invoke-RestMethod -Uri $apiUrl -Method Post -Headers $headers -ContentType 'application/json' -Body $validationBody -TimeoutSec 15
    if (-not $validation.validated) { throw 'El servidor no confirmó el código de vinculación.' }
    Write-AgentLog ('Código de vinculación verificado para ' + $validation.driver)
    Write-Host ('Código de vinculación verificado para ' + $validation.driver) -ForegroundColor Green
} catch {
    Write-AgentLog ('ERROR DE VINCULACIÓN: ' + $_.Exception.Message)
    Write-Host ('ERROR DE VINCULACIÓN: ' + $_.Exception.Message) -ForegroundColor Red
    throw
}
$lastMessage = ''
$lastSignalAt = [DateTime]::MinValue
$utf8 = [System.Text.Encoding]::UTF8

function Read-ScsString([byte[]]$Data, [int]$Offset, [int]$Length) {
    $value = $utf8.GetString($Data, $Offset, $Length)
    return $value.TrimEnd([char[]]@([char]0)).Trim()
}

Write-AgentLog 'Agente validado e iniciado; entrando al bucle de telemetría.'
Write-Host 'Lector iniciado. No requiere TruckSim GPS ni su servidor local.' -ForegroundColor Green
Write-Host 'ETS2 debe estar abierto y el plugin SCS debe estar instalado en bin\win_x64\plugins.' -ForegroundColor DarkGray
Write-Host 'El servicio funciona en segundo plano mientras KAPIBARA está activo.' -ForegroundColor DarkGray
Write-Host ''

try {
    while ($true) {
        try {
            $data = $reader.ReadSnapshot()
            if ($null -eq $data) {
                $message = 'Esperando ETS2 / plugin SCS...'
                if ($message -ne $lastMessage) { Write-Host $message -ForegroundColor Yellow; $lastMessage = $message }
                Start-Sleep -Seconds $interval
                continue
            }

            # Offsets del SCSTelemetryMap_t v1.12.1.
            $sdkActive = [BitConverter]::ToBoolean($data, 0)
            $paused = [BitConverter]::ToBoolean($data, 4)
            $gameId = [BitConverter]::ToUInt32($data, 52)   # 1 = ETS2
            if (-not $sdkActive -or $gameId -ne 1) {
                $message = 'Plugin cargado; esperando que ETS2 esté dentro del juego...'
                if ($message -ne $lastMessage) { Write-Host $message -ForegroundColor Yellow; $lastMessage = $message }
                Start-Sleep -Seconds $interval
                continue
            }

            $x = [BitConverter]::ToDouble($data, 2200)
            $y = [BitConverter]::ToDouble($data, 2208)
            $z = [BitConverter]::ToDouble($data, 2216)
            $speedMs = [BitConverter]::ToSingle($data, 944)
            $rpm = [BitConverter]::ToSingle($data, 948)
            $fuel = [BitConverter]::ToSingle($data, 996)
            $fuelCapacity = [BitConverter]::ToSingle($data, 700)
            $odometer = [BitConverter]::ToSingle($data, 1052)
            $routeDistanceM = [BitConverter]::ToSingle($data, 1056)
            $speedLimitMs = [BitConverter]::ToSingle($data, 1064)
            $plannedDistanceKm = [BitConverter]::ToUInt32($data, 100)
            $onJob = [BitConverter]::ToBoolean($data, 4300)
            $jobFinished = [BitConverter]::ToBoolean($data, 4301)
            $jobCancelled = [BitConverter]::ToBoolean($data, 4302)
            $jobDelivered = [BitConverter]::ToBoolean($data, 4303)

            $brand = Read-ScsString $data 2364 64
            $model = Read-ScsString $data 2492 64
            $cargo = Read-ScsString $data 2620 64
            $destinationCity = Read-ScsString $data 2748 64
            $destinationCompany = Read-ScsString $data 2876 64
            $sourceCity = Read-ScsString $data 3004 64
            $sourceCompany = Read-ScsString $data 3132 64

            $numbers = @($x,$y,$z,$speedMs,$rpm,$fuel,$fuelCapacity,$odometer,$routeDistanceM,$speedLimitMs)
            if ($numbers | Where-Object { [double]::IsNaN([double]$_) -or [double]::IsInfinity([double]$_) }) {
                throw 'El SDK entregó una coordenada o valor no válido.'
            }

            $telemetry = @{
                game = @{ connected = $true; gameName = 'ETS2'; paused = $paused }
                gameplay = @{ onJob = $onJob; jobFinished = $jobFinished; jobCancelled = $jobCancelled; jobDelivered = $jobDelivered }
                truck = @{
                    make = $brand
                    model = $model
                    speed = [Math]::Abs([double]$speedMs)
                    gear = ''
                    engineRpm = [double]$rpm
                    fuel = [double]$fuel
                    fuelCapacity = [double]$fuelCapacity
                    odometer = [double]$odometer
                    placement = @{ x = $x; y = $y; z = $z }
                }
                job = @{
                    cargo = $cargo
                    sourceCity = $sourceCity
                    destinationCity = $destinationCity
                    sourceCompany = $sourceCompany
                    destinationCompany = $destinationCompany
                    plannedDistanceKm = [double]$plannedDistanceKm
                }
                navigation = @{ estimatedDistance = [Math]::Max(0,[double]$routeDistanceM); speedLimit = [Math]::Max(0,[double]$speedLimitMs) }
            }
            $body = @{ clientVersion = '1.5.8-scs-sdk'; telemetry = $telemetry } | ConvertTo-Json -Depth 8 -Compress
            $null = Invoke-RestMethod -Uri $apiUrl -Method Post -Headers $headers -ContentType 'application/json' -Body $body -TimeoutSec 10
            $lastSignalAt = Get-Date

            $status = if ($paused) { 'PAUSADO' } elseif ($onJob) { 'EN RUTA' } else { 'EN JUEGO' }
            $message = ('{0} | X {1:N0} / Z {2:N0} | {3:N0} km/h | {4}' -f $status,$x,$z,([Math]::Abs($speedMs)*3.6),(Get-Date -Format 'HH:mm:ss'))
            Write-Host $message -ForegroundColor Green
            $lastMessage = $message
        }
        catch {
            $message = 'Sin señal / error de envío: ' + $_.Exception.Message
            if ($message -ne $lastMessage) { Write-Host $message -ForegroundColor Yellow; $lastMessage = $message }
        }
        Start-Sleep -Seconds $interval
    }
}
finally {
    if ($reader) { $reader.Dispose() }
}
