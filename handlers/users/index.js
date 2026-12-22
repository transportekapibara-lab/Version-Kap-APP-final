import { getSession, hasAdminAccess, hashPassword } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';

const ROLES = new Set(['OWNER', 'ADMIN', 'MODERADOR', 'USUARIO']);

function sanitizeUser(u) {
  const { passwordHash, ...rest } = u;
  return rest;
}

export default async function handler(req, res) {
  const session = await getSession(req);
  if (!session || !['OWNER', 'ADMIN', 'MODERADOR'].includes(String(session.role || '').toUpperCase())) {
    return res.status(403).json({ error: 'Acceso denegado: solo Moderadores, Admin u Owner' });
  }

  const store = await readStore();
  store.users = Array.isArray(store.users) ? store.users : [];
  store.auditLogs = Array.isArray(store.auditLogs) ? store.auditLogs : [];

  if (req.method === 'GET') {
    const users = store.users.map(sanitizeUser);
    return res.status(200).json({ users });
  }

  const actorRole = String(session?.role || '').toUpperCase();
  const isOwner = actorRole === 'OWNER';

  if (req.method === 'POST') {
    if (!isOwner) {
      return res.status(403).json({ error: 'Solo OWNER puede crear cuentas de staff' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const cleanUsername = String(body.username || '').trim().toLowerCase();
    const cleanName = String(body.name || '').trim();
    const cleanRole = String(body.role || 'MODERADOR').trim().toUpperCase();
    const rawPassword = String(body.password || '');

    if (!cleanUsername || !cleanName || !ROLES.has(cleanRole) || rawPassword.length < 4) {
      return res.status(400).json({ error: 'Datos inválidos (clave mín. 4 caracteres)' });
    }

    const duplicate = store.users.some(
      (u) => String(u.username || '').toLowerCase() === cleanUsername
    );
    if (duplicate) {
      return res.status(409).json({ error: 'Ese usuario ya existe' });
    }

    const nextId = store.users.reduce((max, u) => Math.max(max, Number(u.id) || 0), 0) + 1;
    const newUser = {
      id: nextId,
      username: cleanUsername,
      name: cleanName,
      role: cleanRole,
      active: true,
      passwordHash: hashPassword(rawPassword),
      createdAt: new Date().toISOString()
    };

    store.users.push(newUser);
    store.auditLogs.unshift({
      at: new Date().toISOString(),
      actor: session.username,
      action: 'CREATE_STAFF',
      detail: `${newUser.username} (${newUser.name}, ${newUser.role})`
    });

    await writeStore(store);
    return res.status(201).json({
      ok: true,
      user: sanitizeUser(newUser),
      users: store.users.map(sanitizeUser)
    });
  }

  if (req.method === 'PATCH') {
    // Moderadores, ADMIN y OWNER pueden aprobar cuentas y asignar roles.
    // Solo OWNER puede otorgar o quitar el rol OWNER.


    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const { username, role, active } = body;
    const cleanUsername = String(username || '').trim().toLowerCase();
    const target = store.users.find((u) => String(u.username || '').toLowerCase() === cleanUsername);
    if (!target) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    if (role !== undefined) {
      const cleanRole = String(role).trim().toUpperCase();
      if (!ROLES.has(cleanRole)) {
        return res.status(400).json({ error: 'Rol inválido' });
      }
      if ((cleanRole === 'OWNER' || target.role === 'OWNER') && !isOwner) {
        return res.status(403).json({ error: 'Solo OWNER puede asignar o quitar el rol OWNER' });
      }
      target.role = cleanRole;
    }

    if (typeof active === 'boolean') {
      target.active = active;
      if (active) target.registrationPending = false;
    }

    const hasActiveOwner = store.users.some((u) => u.role === 'OWNER' && u.active !== false);
    if (!hasActiveOwner) {
      return res.status(400).json({ error: 'Debe quedar al menos un OWNER activo' });
    }

    store.auditLogs.unshift({
      at: new Date().toISOString(),
      actor: session.username,
      action: 'UPDATE_USER_STATUS',
      detail: `${target.username}: active=${target.active}, role=${target.role}`
    });

    await writeStore(store);
    return res.status(200).json({
      ok: true,
      user: {
        username: target.username,
        name: target.name,
        role: target.role,
        active: target.active
      }
    });
  }

  return res.status(405).json({ error: 'Método no permitido' });
}