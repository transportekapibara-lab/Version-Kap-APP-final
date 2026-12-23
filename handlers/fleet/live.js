import crypto from 'node:crypto';
import { getSession } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';

const hash = token => crypto.createHash('sha256').update(String(token)).digest('hex');
const clean = (value, max=120) => String(value ?? '').trim().slice(0,max);
const finite = (value, fallback=0) => {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const round = (value, places=2) => Number(Math.max(0, finite(value,0)).toFixed(places));
const driverKey = value => String(value || '').trim().toLowerCase();
const makeId = () => `lt-${Date.now()}-${crypto.randomBytes(5).toString('hex')}`;

function readPayload(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch { return {}; }
  }
  return {};
}

function finishTrip(trip, now, reason='FINALIZADO') {
  trip.endedAt = now;
  trip.status = reason;
  trip.durationSeconds = Math.max(0, Math.round((new Date(now).getTime() - new Date(trip.startedAt).getTime()) / 1000));
  trip.km = round(trip.kmTraveled, 1);
  trip.mode = trip.race ? 'CARRERA' : 'REAL';
  trip.events ||= [];
  trip.events.push({ at:now, type:'FIN_VIAJE', detail:reason === 'ENTREGADO' ? 'Carga entregada' : reason === 'CANCELADO' ? 'Viaje cancelado' : reason === 'INTERRUMPIDO' ? 'Viaje interrumpido o reemplazado' : 'Fin de viaje', speedKmh:trip.lastSpeedKmh || 0, odometer:trip.endOdometer ?? null, kmTraveled:trip.km });
  if (trip.samples?.length) trip.samples[trip.samples.length - 1].final = true;
}

function updateTripLedger(store, driver, snapshot, now) {
  store.liveTrips ||= [];
  const key = driverKey(driver);
  let active = store.liveTrips.find(t => driverKey(t.driver) === key && t.status === 'EN_CURSO');
  const onJob = snapshot.onJob;
  const hasRoute = Boolean(snapshot.job.sourceCity && snapshot.job.destinationCity);
  const routeChanged = Boolean(active?.sourceCity && active?.destinationCity && snapshot.job.sourceCity && snapshot.job.destinationCity && (clean(active.sourceCity,100).toLowerCase() !== clean(snapshot.job.sourceCity,100).toLowerCase() || clean(active.destinationCity,100).toLowerCase() !== clean(snapshot.job.destinationCity,100).toLowerCase()));

  if (active && onJob && hasRoute && routeChanged) {
    finishTrip(active, now, 'INTERRUMPIDO');
    active = null;
  }

  if ((onJob || snapshot.vehicleMoving) && !active) {
    active = {
      id:makeId(), driver, source:'TELEMETRIA', status:'EN_CURSO', mode:'REAL', race:false,
      tripType:onJob ? 'CON_CARGA' : 'SIN_CARGA',
      startedAt:now, endedAt:null,
      sourceCity:snapshot.job.sourceCity || (onJob ? '' : 'Recorrido sin carga'), destinationCity:snapshot.job.destinationCity || (onJob ? '' : 'Sin destino de carga'),
      sourceCompany:snapshot.job.sourceCompany, destinationCompany:snapshot.job.destinationCompany,
      cargo:snapshot.job.cargo || (onJob ? '' : 'SIN CARGA'), plannedDistanceKm:snapshot.job.plannedDistanceKm,
      remainingDistanceKm:snapshot.navigation.estimatedDistanceKm,
      truck:{ ...snapshot.truck },
      startOdometer:snapshot.truck.odometer, lastOdometer:snapshot.truck.odometer,
      endOdometer:null, kmTraveled:0, km:0,
      maxSpeedKmh:0, lastSpeedKmh:0,
      raceLimitKmh:snapshot.raceLimitKmh,
      speedEvents:[], events:[{ at:now, type:'INICIO_VIAJE', detail:'Inicio detectado por telemetría', speedKmh:snapshot.truck.speedKmh, odometer:snapshot.truck.odometer }],
      samples:[], lastSampleAt:null, lastOverspeedAt:null, lastOverspeedKmh:0, lastMovementAt:snapshot.vehicleMoving ? now : null
    };
    store.liveTrips.unshift(active);
  }

  if (!active) return;

  active.lastSeenAt = now;
  active.sourceCity ||= snapshot.job.sourceCity;
  active.destinationCity ||= snapshot.job.destinationCity;
  active.sourceCompany ||= snapshot.job.sourceCompany;
  active.destinationCompany ||= snapshot.job.destinationCompany;
  active.cargo ||= snapshot.job.cargo || (active.tripType === 'SIN_CARGA' ? 'SIN CARGA' : '');
  if (snapshot.vehicleMoving) active.lastMovementAt = now;
  if (snapshot.job.plannedDistanceKm > 0) active.plannedDistanceKm = snapshot.job.plannedDistanceKm;
  if (snapshot.navigation.estimatedDistanceKm > 0) active.remainingDistanceKm = snapshot.navigation.estimatedDistanceKm;
  else if (active.plannedDistanceKm > 0) active.remainingDistanceKm = Math.max(0, active.plannedDistanceKm - active.kmTraveled);
  if ((snapshot.gameplay.jobDelivered || snapshot.gameplay.jobFinished) && !snapshot.gameplay.jobCancelled) active.remainingDistanceKm = 0;
  active.truck = { ...snapshot.truck };
  const previousOdometer = Number(active.lastOdometer ?? active.startOdometer ?? snapshot.truck.odometer);
  const currentOdometer = Number(snapshot.truck.odometer);
  const odometerAdvanced = Number.isFinite(currentOdometer) && Number.isFinite(previousOdometer) && currentOdometer > previousOdometer + 0.0001;
  active.lastOdometer = snapshot.truck.odometer;
  active.endOdometer = snapshot.truck.odometer;
  active.kmTraveled = Math.max(Number(active.kmTraveled)||0, Math.max(0, snapshot.truck.odometer - (Number(active.startOdometer)||0)));
  active.km = round(active.kmTraveled,1);
  // La velocidad del SDK se muestra siempre, incluso sin carga. Para clasificar
  // una carrera solo se usa el odómetro: la cámara libre puede mover coordenadas
  // de posición, pero nunca incrementa el odómetro del camión.
  const verifiedSpeedKmh = snapshot.truck.speedKmh;
  active.lastSpeedKmh = verifiedSpeedKmh;
  active.maxSpeedKmh = Math.max(Number(active.maxSpeedKmh)||0, verifiedSpeedKmh);
  active.raceLimitKmh = snapshot.raceLimitKmh;
  if (odometerAdvanced && verifiedSpeedKmh > active.raceLimitKmh && !active.race) {
    active.race = true;
    active.mode = 'CARRERA';
    active.events.push({ at:now, type:'CLASIFICADO_CARRERA', detail:`Superó ${active.raceLimitKmh} km/h y se confirmó avance del odómetro`, speedKmh:verifiedSpeedKmh });
  }
  if (odometerAdvanced && verifiedSpeedKmh > active.raceLimitKmh) {
    const last = active.lastOverspeedAt ? new Date(active.lastOverspeedAt).getTime() : 0;
    if (!last || Date.now() - last >= 60000 || verifiedSpeedKmh >= (Number(active.lastOverspeedKmh)||0) + 10) {
      const event = { at:now, type:'EXCESO_VELOCIDAD', detail:`Velocidad superior a ${active.raceLimitKmh} km/h con avance confirmado`, speedKmh:verifiedSpeedKmh, position:snapshot.position };
      active.speedEvents.push(event);
      active.events.push(event);
      active.lastOverspeedAt = now;
      active.lastOverspeedKmh = verifiedSpeedKmh;
      if (active.speedEvents.length > 500) active.speedEvents.splice(0, active.speedEvents.length - 500);
    }
  }

  const lastSample = active.lastSampleAt ? new Date(active.lastSampleAt).getTime() : 0;
  if (!lastSample || Date.now() - lastSample >= 30000 || snapshot.jobFinished || snapshot.jobCancelled || !onJob) {
    active.samples ||= [];
    active.samples.push({
      at:now, speedKmh:verifiedSpeedKmh, maxSpeedKmh:active.maxSpeedKmh,
      odometer:snapshot.truck.odometer, kmTraveled:active.kmTraveled,
      remainingDistanceKm:active.remainingDistanceKm, fuel:snapshot.truck.fuel,
      rpm:snapshot.truck.rpm, position:snapshot.position
    });
    if (active.samples.length > 2000) active.samples.splice(0, active.samples.length - 2000);
    active.lastSampleAt = now;
  }

  if (snapshot.gameplay.jobFinished || snapshot.gameplay.jobDelivered || snapshot.gameplay.jobCancelled) {
    const reason = snapshot.gameplay.jobCancelled ? 'CANCELADO' : 'ENTREGADO';
    finishTrip(active, now, reason);
  } else if (active.tripType === 'SIN_CARGA' && !snapshot.vehicleMoving) {
    const stoppedAt = active.lastMovementAt ? new Date(active.lastMovementAt).getTime() : Date.now();
    if (Date.now() - stoppedAt >= 90000) finishTrip(active, now, 'FINALIZADO');
  } else if (active.tripType === 'CON_CARGA' && !onJob) {
    finishTrip(active, now, 'FINALIZADO');
  }
  return active;
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error:'Iniciá sesión para consultar el seguimiento.' });
    try {
      const store = await readStore();
      const now = Date.now();
      const drivers = (store.liveTelemetry || []).map(item => {
        const ageMs = Math.max(0, now - new Date(item.lastSeenAt || 0).getTime());
        const online = Boolean(item.gameConnected) && ageMs <= 30000;
        return { ...item, online, ageMs, liveStatus:!online?'DESCONECTADO':item.paused?'PAUSADO':item.onJob?'EN_RUTA':'EN_JUEGO' };
      });
      return res.status(200).json({ drivers, liveTrips:store.liveTrips || [] });
    } catch (error) {
      return res.status(500).json({ error:error?.message || 'No se pudo consultar la telemetría.' });
    }
  }

  if (req.method !== 'POST') return res.status(405).json({ error:'Método no permitido.' });
  const auth = String(req.headers.authorization || '');
  const token = auth.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token || token.length < 24) return res.status(401).json({ error:'Falta el código de vinculación.' });

  const body = readPayload(req);
  const source = body.telemetry && typeof body.telemetry === 'object' ? body.telemetry : body;
  const now = new Date().toISOString();
  const gameConnected = Boolean(source.gameConnected ?? source.game?.connected);
  const truck = source.truck && typeof source.truck === 'object' ? source.truck : {};
  const placement = truck.placement || source.position || {};
  const job = source.job && typeof source.job === 'object' ? source.job : {};
  const speedKmh = Math.max(0,Math.min(500,finite(source.speedKmh, finite(truck.speed,0)*3.6)));
  const routeDistanceKm = Math.max(0,finite(source.navigation?.estimatedDistance,0)/1000);
  const snapshot = {
    gameConnected,
    paused:Boolean(source.paused ?? source.game?.paused),
    onJob:Boolean(source.onJob ?? job.onJob ?? source.gameplay?.onJob ?? job.active),
    gameplay:{ jobFinished:Boolean(source.gameplay?.jobFinished), jobDelivered:Boolean(source.gameplay?.jobDelivered), jobCancelled:Boolean(source.gameplay?.jobCancelled) },
    gameName:clean(source.gameName || source.game?.gameName || 'ETS2',20),
    truck:{
      make:clean(truck.make || truck.brand || '',50),
      model:clean(truck.model || truck.name || '',70),
      speedKmh,
      rpm:Math.max(0,Math.min(20000,finite(truck.engineRpm || truck.rpm,0))),
      fuel:Math.max(0,Math.min(5000,finite(truck.fuel,0))),
      fuelCapacity:Math.max(0,Math.min(5000,finite(truck.fuelCapacity,0))),
      gear:clean(truck.gear ?? '',12),
      odometer:Math.max(0,finite(truck.odometer,0))
    },
    job:{
      cargo:clean(job.cargo || job.cargoName || job.cargoId || '',100),
      sourceCity:clean(job.sourceCity || job.source || '',80),
      destinationCity:clean(job.destinationCity || job.destination || '',80),
      sourceCompany:clean(job.sourceCompany || '',80),
      destinationCompany:clean(job.destinationCompany || '',80),
      plannedDistanceKm:Math.max(0,finite(job.plannedDistanceKm,0))
    },
    position:{ x:finite(placement.x,null), y:finite(placement.y,null), z:finite(placement.z,null), heading:finite(placement.heading,null) },
    navigation:{
      estimatedDistanceKm:routeDistanceKm,
      speedLimitKmh:Math.max(0,finite(source.navigation?.speedLimit,0)*3.6)
    },
    clientVersion:clean(body.clientVersion || '1.0.0',20),
    lastSeenAt:now
  };

  for (let attempt=0; attempt<5; attempt++) {
    try {
      const store = await readStore();
      store.liveTokens ||= [];
      store.liveTelemetry ||= [];
      store.liveTrips ||= [];
      const tokenRecord = store.liveTokens.find(t => t.tokenHash === hash(token) && !t.revokedAt);
      if (!tokenRecord) return res.status(401).json({ error:'Código inválido o revocado. Pedile otro al administrador.' });
      if (body.validateOnly === true) return res.status(200).json({ ok:true, validated:true, driver:tokenRecord.driver });
      const raceLimitKmh = Math.max(1,Math.min(500,finite(store.config?.raceLimit,100)));
      snapshot.raceLimitKmh = raceLimitKmh;
      const index = store.liveTelemetry.findIndex(t => driverKey(t.driver) === driverKey(tokenRecord.driver));
      const previous = index >= 0 ? store.liveTelemetry[index] : null;
      const previousAt = previous?.lastSeenAt ? new Date(previous.lastSeenAt).getTime() : 0;
      const elapsedSeconds = previousAt > 0 ? Math.max(0.5, Math.min(30, (Date.now() - previousAt) / 1000)) : 0;
      const odometerDelta = previous?.truck?.odometer !== undefined ? snapshot.truck.odometer - Number(previous.truck.odometer) : 0;
      // No usar coordenadas de posición para decidir movimiento: la cámara 0 puede
      // alterar la vista/posición reportada. El odómetro es la confirmación del camión.
      snapshot.vehicleMoving = Boolean(elapsedSeconds > 0 && odometerDelta > 0.0001);
      const entry = { driver:tokenRecord.driver, ...snapshot };
      if (index >= 0) {
        const existingTime = new Date(store.liveTelemetry[index].lastSeenAt || 0).getTime();
        if (Date.now() >= existingTime) store.liveTelemetry[index] = entry;
      } else {
        store.liveTelemetry.unshift(entry);
      }
      const activeTrip = updateTripLedger(store, tokenRecord.driver, snapshot, now);
      const liveEntry = store.liveTelemetry.find(t => driverKey(t.driver) === driverKey(tokenRecord.driver));
      if (liveEntry) liveEntry.tripSummary = activeTrip?.status === 'EN_CURSO' ? {
        maxSpeedKmh:activeTrip.maxSpeedKmh, kmTraveled:activeTrip.kmTraveled,
        remainingDistanceKm:activeTrip.remainingDistanceKm, plannedDistanceKm:activeTrip.plannedDistanceKm,
        race:Boolean(activeTrip.race), raceLimitKmh:activeTrip.raceLimitKmh
      } : null;
      tokenRecord.lastSeenAt = now;
      await writeStore(store);
      return res.status(200).json({ ok:true, driver:tokenRecord.driver, receivedAt:now, maxSpeedKmh:snapshot.truck.speedKmh });
    } catch (error) {
      if (!String(error?.message || '').includes('Otro usuario modificó') || attempt === 4) {
        return res.status(500).json({ error:error?.message || 'No se pudo guardar la señal en vivo.' });
      }
      await new Promise(resolve => setTimeout(resolve, 35 * (attempt + 1)));
    }
  }
  return res.status(409).json({ error:'Hay muchas actualizaciones simultáneas. Reintentá.' });
}
