import { getSession, hashPassword } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';

const ROLES = new Set(['OWNER', 'ADMIN', 'MODERADOR', 'USUARIO']);

function sanitizeUser(u) {
  const { passwordHash, ...rest } = u;
  return rest;
}

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'PATCH') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const session = await getSession(req);
  const role = String(session?.role || '').toUpperCase();
  if (!session || !['OWNER', 'ADMIN', 'MODERADOR'].includes(role)) {
    return res.status(403).json({ error: 'Solo Moderadores, ADMIN u OWNER pueden gestionar aprobaciones' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const store = await readStore();
    store.users = Array.isArray(store.users) ? store.users : [];
    store.auditLogs = Array.isArray(store.auditLogs) ? store.auditLogs : [];

    if (req.method === 'POST') {
      if (role !== 'OWNER') return res.status(403).json({ error: 'Solo OWNER puede crear cuentas de staff' });
      const cleanUsername = String(body.username || '').trim().toLowerCase();
      const cleanName = String(body.name || '').trim();
      const cleanRole = String(body.role || 'MODERADOR').trim().toUpperCase();
      const rawPassword = String(body.password || '');

      if (!cleanUsername || !cleanName || !ROLES.has(cleanRole) || rawPassword.length < 4) {
        return res.status(400).json({ error: 'Datos inválidos (clave mín. 4 caracteres)' });
      }

      const duplicate = store.users.some((u) => String(u.username || '').toLowerCase() === cleanUsername);
      if (duplicate) {
        return res.status(409).json({ error: 'Ese usuario ya existe' });
      }

      const nextId =
        store.users.reduce((max, u) => Math.max(max, Number(u.id) || 0), 0) + 1;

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
      const safeUsers = store.users.map(sanitizeUser);
      return res.status(201).json({ ok: true, user: sanitizeUser(newUser), users: safeUsers });
    }

    // PATCH: editar miembro existente
    const { id, currentUsername, username, name, role: nextRoleRaw, active, resetPassword } = body;

    const cleanUsername = String(username || '').trim().toLowerCase();
    const cleanCurrentUsername = String(currentUsername || username || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();
    const cleanRole = String(nextRoleRaw || '').trim().toUpperCase();

    if ((!id && !cleanCurrentUsername) || !cleanUsername || !cleanName || !ROLES.has(cleanRole)) {
      return res.status(400).json({ error: 'Datos inválidos para editar staff' });
    }

    const target = store.users.find(
      (u) => (id && String(u.id) === String(id)) || String(u.username || '').toLowerCase() === cleanCurrentUsername
    );
    if (!target) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }

    const duplicate = store.users.some(
      (u) => u !== target && String(u.username || '').toLowerCase() === cleanUsername
    );
    if (duplicate) {
      return res.status(409).json({ error: 'Ese usuario ya existe' });
    }

    const before = `${target.username} (${target.name}, ${target.role})`;
    target.username = cleanUsername;
    target.name = cleanName;
    if ((cleanRole === 'OWNER' || target.role === 'OWNER') && role !== 'OWNER') {
      return res.status(403).json({ error: 'Solo OWNER puede asignar o quitar el rol OWNER' });
    }
    target.role = cleanRole;
    if (typeof active === 'boolean') {
      target.active = active;
      if (active) target.registrationPending = false;
    }

    if (resetPassword && String(resetPassword).length >= 4) {
      target.passwordHash = hashPassword(String(resetPassword));
      target.passwordResetAt = new Date().toISOString();
    }

    const hasActiveOwner = store.users.some((u) => u.role === 'OWNER' && u.active !== false);
    if (!hasActiveOwner) {
      return res.status(400).json({ error: 'Debe quedar al menos un OWNER activo' });
    }

    store.auditLogs.unshift({
      at: new Date().toISOString(),
      actor: session.username,
      action: 'UPDATE_STAFF',
      detail: `${before} -> ${target.username} (${target.name}, ${target.role})`
    });

    await writeStore(store);
    const safeUsers = store.users.map(sanitizeUser);
    return res.status(200).json({ ok: true, user: sanitizeUser(target), users: safeUsers });
  } catch (err) {
    console.error('Error en /api/admin/users:', err);
    return res.status(500).json({ error: err?.message || 'Error interno al gestionar staff' });
  }
}