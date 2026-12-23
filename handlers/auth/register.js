import { hashPassword } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const username = String(body.username || '').trim().toLowerCase();
    const name = String(body.name || '').trim();
    const password = String(body.password || '');
    if (!/^[a-z0-9_.-]{3,32}$/.test(username) || name.length < 2 || name.length > 80 || password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Revisá los datos: usuario de 3 a 32 caracteres y contraseña de 6 como mínimo.' });
    }
    const store = await readStore();
    store.users = Array.isArray(store.users) ? store.users : [];
    if (store.users.some(u => String(u.username || '').toLowerCase() === username)) {
      return res.status(409).json({ error: 'Ese nombre de usuario ya está registrado.' });
    }
    const id = store.users.reduce((max, u) => Math.max(max, Number(u.id) || 0), 0) + 1;
    store.users.push({
      id,
      username,
      name,
      role: 'USUARIO',
      active: false,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
      registrationPending: true
    });
    await writeStore(store);
    return res.status(201).json({ ok: true, pendingApproval: true });
  } catch (error) {
    console.error('[KAPIBARA REGISTER]', error);
    return res.status(500).json({ error: 'No se pudo procesar el registro.' });
  }
}
