import { getSession, hasAdminAccess } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';
import crypto from 'node:crypto';

const clean = (v, max=120) => String(v ?? '').trim().slice(0,max);
const id = () => `fl-${Date.now()}-${Math.random().toString(36).slice(2,7)}`;
const tokenHash = token => crypto.createHash('sha256').update(String(token)).digest('hex');

export default async function handler(req, res) {
  const session = await getSession(req);
  if (!session) return res.status(401).json({ error: 'Iniciá sesión para acceder a la flota.' });
  try {
    const store = await readStore();
    store.vehicles ||= [];
    store.assignments ||= [];
    store.maintenance ||= [];
    store.liveTokens ||= [];
    store.liveTelemetry ||= [];
    store.liveTrips ||= [];

    if (req.method === 'GET') {
      const vehicles = store.vehicles.map(v => ({
        ...v,
        currentAssignment: store.assignments.find(a => a.vehicleId === v.id && !a.endedAt) || null,
        maintenanceHistory: store.maintenance.filter(m => m.vehicleId === v.id)
      }));
      const nowMs = Date.now();
      const liveTelemetry = store.liveTelemetry.map(entry => {
        const ageMs = Math.max(0, nowMs - new Date(entry.lastSeenAt || 0).getTime());
        const online = Boolean(entry.gameConnected) && ageMs <= 30000;
        return { ...entry, online, ageMs, liveStatus: !online ? 'DESCONECTADO' : entry.paused ? 'PAUSADO' : entry.onJob ? 'EN_RUTA' : 'EN_JUEGO' };
      }).sort((a,b) => String(a.driver).localeCompare(String(b.driver),'es'));
      const liveTokens = store.liveTokens.map(t => ({ id:t.id, driver:t.driver, createdAt:t.createdAt, lastSeenAt:t.lastSeenAt || null, revokedAt:t.revokedAt || null, active:!t.revokedAt }));
      return res.status(200).json({ vehicles, assignments: store.assignments, maintenance: store.maintenance, liveTelemetry, liveTokens, liveTrips:store.liveTrips });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
    if (!hasAdminAccess(session)) return res.status(403).json({ error: 'Solo ADMIN u OWNER pueden modificar la flota.' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const action = clean(body.action,40);
    const p = body.payload || {};
    const now = new Date().toISOString();
    let responseData = { ok:true };

    if (action === 'CREATE_VEHICLE') {
      const name = clean(p.name,80), brand = clean(p.brand,50), model = clean(p.model,70);
      if (!name || !brand || !model) return res.status(400).json({ error: 'Completá nombre, marca y modelo.' });
      if (store.vehicles.some(v => v.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ error: 'Ya existe un vehículo con ese nombre.' });
      const vehicle = { id:id(), name, brand, model, plate:clean(p.plate,20), color:clean(p.color,40), notes:clean(p.notes,500), status:'DISPONIBLE', createdAt:now, odometer:Number(p.odometer)||0 };
      store.vehicles.unshift(vehicle);
      store.auditLogs.unshift({ at:now, actor:session.username, action:'FLEET_CREATE_VEHICLE', detail:`${brand} ${model} (${name})` });
    } else if (action === 'UPDATE_VEHICLE') {
      const v = store.vehicles.find(x => x.id === p.id);
      if (!v) return res.status(404).json({ error:'Vehículo no encontrado.' });
      for (const key of ['name','brand','model','plate','color','notes']) if (p[key] !== undefined) v[key] = clean(p[key], key==='notes'?500:100);
      if (p.odometer !== undefined) v.odometer = Math.max(0,Number(p.odometer)||0);
      if (['DISPONIBLE','EN_SERVICIO','FUERA_SERVICIO'].includes(p.status)) v.status = p.status;
      v.updatedAt = now;
    } else if (action === 'DELETE_VEHICLE') {
      const v = store.vehicles.find(x => x.id === p.id);
      if (!v) return res.status(404).json({ error:'Vehículo no encontrado.' });
      if (store.assignments.some(a => a.vehicleId === v.id && !a.endedAt)) return res.status(409).json({ error:'Primero finalizá la asignación activa.' });
      store.vehicles = store.vehicles.filter(x => x.id !== v.id);
      store.auditLogs.unshift({ at:now, actor:session.username, action:'FLEET_DELETE_VEHICLE', detail:v.name });
    } else if (action === 'ASSIGN') {
      const v = store.vehicles.find(x => x.id === p.vehicleId);
      const driver = clean(p.driver,100);
      if (!v || !driver) return res.status(400).json({ error:'Seleccioná un camión y un conductor.' });
      if (v.status === 'FUERA_SERVICIO') return res.status(409).json({ error:'El vehículo está fuera de servicio.' });
      const active = store.assignments.find(a => a.vehicleId === v.id && !a.endedAt);
      if (active) return res.status(409).json({ error:'Este camión ya tiene un conductor asignado.' });
      store.assignments.unshift({ id:id(), vehicleId:v.id, vehicleName:v.name, driver, assignedAt:now, notes:clean(p.notes,300), assignedBy:session.username });
      v.status = 'ASIGNADO';
      store.auditLogs.unshift({ at:now, actor:session.username, action:'FLEET_ASSIGN', detail:`${v.name} → ${driver}` });
    } else if (action === 'UNASSIGN') {
      const a = store.assignments.find(x => x.id === p.assignmentId && !x.endedAt);
      if (!a) return res.status(404).json({ error:'Asignación activa no encontrada.' });
      a.endedAt = now;
      a.endedBy = session.username;
      a.endNotes = clean(p.notes,300);
      const v = store.vehicles.find(x => x.id === a.vehicleId);
      if (v && v.status === 'ASIGNADO') v.status = 'DISPONIBLE';
      store.auditLogs.unshift({ at:now, actor:session.username, action:'FLEET_UNASSIGN', detail:`${a.vehicleName} ← ${a.driver}` });
    } else if (action === 'CREATE_LIVE_TOKEN') {
      const driver = clean(p.driver,100);
      if (!driver) return res.status(400).json({ error:'Seleccioná un conductor.' });
      const token = crypto.randomBytes(32).toString('base64url');
      for (const existing of store.liveTokens) {
        if (String(existing.driver).toLowerCase() === driver.toLowerCase() && !existing.revokedAt) existing.revokedAt = now;
      }
      store.liveTokens.unshift({ id:id(), driver, tokenHash:tokenHash(token), createdAt:now, createdBy:session.username, lastSeenAt:null, revokedAt:null });
      store.auditLogs.unshift({ at:now, actor:session.username, action:'FLEET_LIVE_TOKEN_CREATE', detail:driver });
      responseData = { ok:true, token, driver };
    } else if (action === 'REVOKE_LIVE_TOKEN') {
      const entry = store.liveTokens.find(t => t.id === p.id && !t.revokedAt);
      if (!entry) return res.status(404).json({ error:'Vinculación no encontrada o ya revocada.' });
      entry.revokedAt = now;
      store.auditLogs.unshift({ at:now, actor:session.username, action:'FLEET_LIVE_TOKEN_REVOKE', detail:entry.driver });
    } else if (action === 'ADD_MAINTENANCE') {
      const v = store.vehicles.find(x => x.id === p.vehicleId);
      const description = clean(p.description,300);
      if (!v || !description) return res.status(400).json({ error:'Seleccioná el camión y describí el mantenimiento.' });
      const entry = { id:id(), vehicleId:v.id, vehicleName:v.name, type:clean(p.type,50)||'Revisión', description, date:clean(p.date,30)||now.slice(0,10), odometer:Math.max(0,Number(p.odometer)||Number(v.odometer)||0), cost:Math.max(0,Number(p.cost)||0), status:'REGISTRADO', createdAt:now, createdBy:session.username };
      store.maintenance.unshift(entry);
      store.auditLogs.unshift({ at:now, actor:session.username, action:'FLEET_MAINTENANCE', detail:`${v.name}: ${description}` });
    } else if (action === 'UPDATE_MAINTENANCE') {
      const m = store.maintenance.find(x => x.id === p.id);
      if (!m) return res.status(404).json({ error:'Registro no encontrado.' });
      if (!['REGISTRADO','EN_PROCESO','COMPLETADO'].includes(p.status)) return res.status(400).json({ error:'Estado inválido.' });
      m.status = p.status;
      m.updatedAt = now;
    } else {
      return res.status(400).json({ error:`Acción desconocida: ${action}` });
    }

    store.auditLogs ||= [];
    await writeStore(store);
    return res.status(200).json(responseData);
  } catch (error) {
    console.error('[KAPIBARA FLEET]',error);
    return res.status(500).json({ error:error?.message || 'Error interno de flota.' });
  }
}
