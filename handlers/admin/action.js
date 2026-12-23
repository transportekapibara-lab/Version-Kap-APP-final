import { getSession, hasAdminAccess } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const session = await getSession(req);
  if (!hasAdminAccess(session)) {
    return res.status(403).json({ error: 'Sin permisos de administrador' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const action = String(body.action || '');
    const payload = body.payload || {};
    const store = await readStore();

    if (action === 'SAVE_CONFIG') {
      store.config = {
        realLimit: Number(payload.realLimit) || store.config.realLimit,
        raceLimit: Number(payload.raceLimit) || store.config.raceLimit,
        inactiveDays: Number(payload.inactiveDays) || store.config.inactiveDays
      };
      store.auditLogs.unshift({
        at: new Date().toISOString(),
        actor: session.username,
        action: 'SAVE_CONFIG',
        detail: JSON.stringify(store.config)
      });
      await writeStore(store);
      return res.status(200).json({ ok: true, config: store.config });
    }

    if (action === 'TOGGLE_BAN') {
      const driver = String(payload.driver || '').trim();
      if (!driver) return res.status(400).json({ error: 'Falta conductor' });

      const idx = store.banned.findIndex((b) => (b.name || b.driver) === driver);
      if (idx >= 0) {
        store.banned.splice(idx, 1);
      } else {
        store.banned.push({
          name: driver,
          trucksbook: driver,
          trips: 0,
          km: 0,
          lastRoute: '-',
          lastTripAt: null,
          banned: true
        });
      }

      store.auditLogs.unshift({
        at: new Date().toISOString(),
        actor: session.username,
        action: 'TOGGLE_BAN',
        detail: driver
      });
      await writeStore(store);
      return res.status(200).json({ ok: true, banned: store.banned });
    }

    if (action === 'BACKUP_JSON') {
      return res.status(200).json({
        ok: true,
        backup: {
          exportedAt: new Date().toISOString(),
          config: store.config,
          tripsCount: store.trips.length,
          trips: store.trips,
          vehicles: store.vehicles || [],
          assignments: store.assignments || [],
          maintenance: store.maintenance || [],
          liveTelemetry: store.liveTelemetry || [],
          liveTokens: (store.liveTokens || []).map(({tokenHash, ...entry}) => entry),
          banned: store.banned,
          users: store.users,
          auditLogs: store.auditLogs
        }
      });
    }

    if (action === 'CLEAR_TRIPS') {
  const sessionRole = String(session?.role || '').trim().toUpperCase();
  if (!['OWNER', 'ADMIN', 'MODERADOR'].includes(sessionRole)) {
    return res.status(403).json({ error: 'Sin permisos para limpiar viajes' });
  }
  store.trips = [];
  store.auditLogs.unshift({
    at: new Date().toISOString(),
    actor: session.username,
    action: 'CLEAR_TRIPS',
    detail: 'Historial de viajes limpiado'
  });
  await writeStore(store);
  return res.status(200).json({ ok: true });
}

    return res.status(400).json({ error: `Acción no soportada: ${action}` });
  } catch (err) {
    console.error('Error en /api/admin/action:', err);
    return res.status(500).json({ error: err?.message || 'Error interno en admin/action' });
  }
}