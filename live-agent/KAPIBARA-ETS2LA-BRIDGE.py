import json
import os
import sys
import time
import urllib.request
import urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONFIG_PATH = ROOT / 'config.json'
LOG_PATH = ROOT / 'agent.log'

def log(message):
    try:
        with LOG_PATH.open('a', encoding='utf-8') as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [ETS2LA] {message}\n")
    except Exception:
        pass

def val(obj, name, default=None):
    try:
        return getattr(obj, name)
    except Exception:
        return default

def decode(value):
    if isinstance(value, bytes):
        return value.split(b'\0', 1)[0].decode('utf-8', 'replace').strip()
    return str(value or '').strip()

def post(url, token, payload):
    data = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    req = urllib.request.Request(url, data=data, headers={
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json',
        'User-Agent': 'KAPIBARA-ETS2LA/1.0'
    }, method='POST')
    with urllib.request.urlopen(req, timeout=12) as response:
        return response.read()

def main():
    if not CONFIG_PATH.exists():
        log('No existe config.json; esperando configuración.')
        return 2
    cfg = json.loads(CONFIG_PATH.read_text(encoding='utf-8-sig'))
    token = str(cfg.get('driverToken', '')).strip()
    api = str(cfg.get('kapibaraApiUrl', '')).strip()
    interval = max(1, min(10, int(cfg.get('sendEverySeconds', 2) or 2)))
    if not token or not api:
        log('Falta el código de vinculación o la URL de API.')
        return 2

    from ets2la_telemetry import TelemetryReader
    reader = None
    last_status = None
    last_post = 0.0
    last_reconnect = 0.0
    log('Puente ETS2LA iniciado; esperando el plugin en ETS2.')
    while True:
        try:
            now = time.monotonic()
            if reader is None or (not reader.connected() and now - last_reconnect > 5):
                reader = TelemetryReader()
                last_reconnect = now
            if not reader.connected():
                status = 'Esperando ets2la_telemetry.dll / ETS2...'
                if status != last_status:
                    log(status); last_status = status
                time.sleep(interval)
                continue

            stats = reader.stats()
            if not bool(val(stats, 'active', False)) or float(val(stats, 'since_last_publish_ms', 999999) or 999999) > 2500:
                status = 'Sin señal reciente del juego; se descarta telemetría vieja.'
                if status != last_status:
                    log(status); last_status = status
                time.sleep(interval)
                continue
            snap = reader.get_latest_telemetry()
            if snap is None or not val(snap, 'valid', False):
                time.sleep(0.25)
                continue
            game = val(snap, 'game')
            truck = val(snap, 'truck')
            job = val(snap, 'job')
            game_id = int(val(game, 'id', 0) or 0)
            paused = bool(val(game, 'paused', True))
            truck_present = bool(val(truck, 'present', False))
            if game_id != 1 or paused or not truck_present:
                status = 'ETS2 en menú/pausa o sin camión; no se envían muestras.'
                if status != last_status:
                    log(status); last_status = status
                time.sleep(interval)
                continue

            speed_ms = float(val(truck, 'speed', 0.0) or 0.0)
            odometer = float(val(truck, 'odometer', 0.0) or 0.0)
            world = val(truck, 'world')
            position = val(world, 'position')
            x = float(val(position, 'x', 0.0) or 0.0)
            y = float(val(position, 'y', 0.0) or 0.0)
            z = float(val(position, 'z', 0.0) or 0.0)
            on_job = bool(val(job, 'present', False))
            telemetry = {
                'game': {'connected': True, 'gameName': 'ETS2', 'paused': False},
                'gameplay': {'onJob': on_job, 'jobFinished': False, 'jobCancelled': False, 'jobDelivered': False},
                'truck': {
                    'make': decode(val(truck, 'brand', '')),
                    'model': decode(val(truck, 'name', '')),
                    'speed': speed_ms,
                    'gear': str(val(truck, 'gear', '')),
                    'engineRpm': float(val(truck, 'engine_rpm', 0.0) or 0.0),
                    'fuel': float(val(truck, 'fuel', 0.0) or 0.0),
                    'fuelCapacity': float(val(truck, 'fuel_capacity', 0.0) or 0.0),
                    'odometer': odometer,
                    'placement': {'x': x, 'y': y, 'z': z}
                },
                'job': {
                    'cargo': decode(val(job, 'cargo', '')) if on_job else '',
                    'sourceCity': decode(val(job, 'source_city', '')) if on_job else '',
                    'destinationCity': decode(val(job, 'destination_city', '')) if on_job else '',
                    'sourceCompany': decode(val(job, 'source_company', '')) if on_job else '',
                    'destinationCompany': decode(val(job, 'destination_company', '')) if on_job else '',
                    'plannedDistanceKm': float(val(job, 'planned_distance_km', 0) or 0) if on_job else 0
                },
                'navigation': {'estimatedDistance': 0, 'speedLimit': 0}
            }
            post(api, token, {'clientVersion': '1.1.2-ets2la', 'telemetry': telemetry})
            last_post = now
            status = f"ETS2 conectado | {abs(speed_ms) * 3.6:.1f} km/h | odómetro {odometer:.1f} km"
            if status != last_status:
                log(status); last_status = status
        except urllib.error.HTTPError as e:
            log(f'Error API HTTP {e.code}: {e.read(500).decode("utf-8", "replace")}')
        except Exception as e:
            log(f'Esperando/reconectando: {type(e).__name__}: {e}')
            reader = None
        time.sleep(interval)

if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:
        log(f'ERROR FATAL: {type(exc).__name__}: {exc}')
        raise
