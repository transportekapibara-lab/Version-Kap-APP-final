import { createSessionCookie, verifyPassword } from '../../lib/auth.js';
import { readStore } from '../../lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const { username, password } = req.body || {};
  const store = await readStore();
  const user = store.users.find(u => u.username.toLowerCase() === String(username || '').trim().toLowerCase());
  if (!user || !user.active || !verifyPassword(String(password || ''), user.passwordHash)) {
    return res.status(401).json({ error: 'Credenciales inválidas o cuenta inactiva' });
  }
  await createSessionCookie(res, { username: user.username, name: user.name, role: user.role });
  return res.status(200).json({ authenticated: true, user: { username: user.username, name: user.name, role: user.role } });
}
