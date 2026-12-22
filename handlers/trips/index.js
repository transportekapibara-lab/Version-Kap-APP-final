import { readStore } from '../../lib/store.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function readDriverRoster() {
  try {
    const file = path.resolve(__dirname, '../../conductores.txt');
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).map(line => {
      const separator = line.lastIndexOf(':');
      if (separator < 1) return null;
      const name = line.slice(0, separator).trim();
      const trucksbook = line.slice(separator + 1).trim();
      return name && trucksbook ? { name, trucksbook } : null;
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function isRaceTrip(trip, raceLimit) {
  const mode = String(trip?.mode || trip?.type || trip?.category || '').trim().toUpperCase();
  if (['RACE', 'CARRERA', 'COMPETITION'].includes(mode)) return true;
  if (String(trip?.source || '').toUpperCase() === 'TELEMETRIA') return Boolean(trip?.race);
  const speed = Number(trip?.maxSpeed ?? trip?.speed ?? 0);
  const limit = Number(raceLimit) || 100;
  return Number.isFinite(speed) && speed > limit;
}

function parseTripTime(raw) {
  if (!raw) return 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const value = String(raw).trim();
  if (!value) return 0;

  const match = value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (match) {
    const [, day, month, year, hours = '0', minutes = '0', seconds = '0'] = match;
    const parsed = new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds));
    if (parsed.getFullYear() === Number(year) && parsed.getMonth() === Number(month) - 1 && parsed.getDate() === Number(day)) {
      return parsed.getTime();
    }
    return 0;
  }

  const direct = Date.parse(value);
  return Number.isNaN(direct) ? 0 : direct;
}

function getTripTimeMs(trip) {
  const candidates = [trip?.timestamp, trip?.createdAt, trip?.lastTripAt, trip?.date];
  let best = 0;
  for (const raw of candidates) {
    const parsed = parseTripTime(raw);
    if (parsed > best) best = parsed;
  }
  return best;
}

export default async function handler(req, res) {
  const store = await readStore();
  const mode = String(req.query.mode || 'ALL').trim().toUpperCase();
  const raceLimit = Number(store.config?.raceLimit) || 100;
  const importedTrips = Array.isArray(store.trips) ? store.trips : [];
  const telemetryTrips = (Array.isArray(store.liveTrips) ? store.liveTrips : [])
    .filter(t => t.status !== 'EN_CURSO')
    .map(t => ({
      id:t.id, source:'TELEMETRIA', driver:t.driver,
      origin:t.sourceCity || '-', destination:t.destinationCity || '-',
      km:Number(t.km ?? t.kmTraveled) || 0, maxSpeed:Number(t.maxSpeedKmh) || 0,
      date:t.startedAt || t.endedAt || '', lastTripAt:t.endedAt || t.startedAt || null,
      mode:t.race ? 'CARRERA' : 'REAL', race:Boolean(t.race),
      cargo:t.cargo || '', truck:t.truck || {}, startedAt:t.startedAt, endedAt:t.endedAt,
      durationSeconds:Number(t.durationSeconds) || 0, bitacora:t.events || [], samples:t.samples || [], speedEvents:t.speedEvents || []
    }));
  const trips = [...importedTrips, ...telemetryTrips];

  const filteredTrips = trips.filter(t => {
    if (mode === 'REAL') return !isRaceTrip(t, raceLimit);
    if (mode === 'RACE' || mode === 'CARRERA') return isRaceTrip(t, raceLimit);
    return true;
  });

  const driverMap = new Map();
  for (const t of filteredTrips) {
    const name = String(t.driver || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const tripMs = getTripTimeMs(t);
    const routeLabel = `${t.origin || '-'} → ${t.destination || '-'}${t.date ? ` · ${t.date}` : ''}`;

    // TrucksBookID from CSV identifies a trip, not a driver's public profile.
    // Keep only a separately supplied profile ID; conductores.txt overrides it below.
    const tripProfileId = t.trucksbook && t.trucksbook !== t.trucksbookId ? t.trucksbook : '';
    const curr = driverMap.get(key) || {
      name,
      trucksbook: tripProfileId,
      trips: 0,
      km: 0,
      telemetryTrips: 0,
      telemetryKm: 0,
      lastRoute: routeLabel,
      lastTripAt: t.lastTripAt || t.timestamp || t.date || null,
      lastTripMs: tripMs,
      banned: Boolean(t.banned)
    };

    curr.trips += 1;
    curr.km += Number(t.km) || 0;
    if (t.source === 'TELEMETRIA') { curr.telemetryTrips += 1; curr.telemetryKm += Number(t.km) || 0; }
    if (tripMs >= curr.lastTripMs) {
      curr.lastTripMs = tripMs;
      curr.lastTripAt = t.lastTripAt || t.timestamp || t.date || curr.lastTripAt;
      curr.lastRoute = routeLabel;
    }
    if (!curr.trucksbook && tripProfileId) {
      curr.trucksbook = tripProfileId;
    }
    curr.banned = curr.banned || Boolean(t.banned);
    driverMap.set(key, curr);
  }

  // Apply the persistent ban list to the driver list returned to the UI.
  // The admin action stores bans in store.banned, separately from trip rows.
  for (const bannedEntry of (Array.isArray(store.banned) ? store.banned : [])) {
    const name = String(bannedEntry?.name || bannedEntry?.driver || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const existing = driverMap.get(key);
    if (existing) {
      existing.banned = true;
    } else {
      driverMap.set(key, {
        name,
        trucksbook: String(bannedEntry?.trucksbook || ''),
        trips: 0,
        km: 0,
        telemetryTrips: 0,
        telemetryKm: 0,
        lastRoute: '-',
        lastTripAt: null,
        lastTripMs: 0,
        banned: true
      });
    }
  }

  // Keep the complete original driver roster visible, even when a driver has
  // no trip rows yet. The roster also contains the canonical TrucksBook IDs.
  for (const rosterDriver of readDriverRoster()) {
    const key = rosterDriver.name.toLowerCase();
    const existing = driverMap.get(key);
    if (existing) {
      existing.trucksbook = rosterDriver.trucksbook;
    } else {
      driverMap.set(key, {
        name: rosterDriver.name,
        trucksbook: rosterDriver.trucksbook,
        trips: 0,
        km: 0,
        telemetryTrips: 0,
        telemetryKm: 0,
        lastRoute: '-',
        lastTripAt: null,
        lastTripMs: 0,
        banned: false
      });
    }
  }

  const allActiveTrips = trips.filter(t => !t.banned);
  const kpis = {
    totalTrips: allActiveTrips.length,
    realTrips: allActiveTrips.filter(t => !isRaceTrip(t, raceLimit)).length,
    raceTrips: allActiveTrips.filter(t => isRaceTrip(t, raceLimit)).length,
    totalKm: allActiveTrips.reduce((acc, t) => acc + (Number(t.km) || 0), 0)
  };

  const drivers = Array.from(driverMap.values())
    .map(({ lastTripMs, ...rest }) => rest)
    .sort((a, b) => b.km - a.km);

  const bannedDrivers = Array.from(driverMap.values())
    .filter(d => d.banned)
    .map(({ lastTripMs, ...rest }) => rest);

  return res.status(200).json({
    config: store.config,
    kpis,
    drivers,
    trips: filteredTrips,
    banned: bannedDrivers,
    auditLogs: store.auditLogs || []
  });
}