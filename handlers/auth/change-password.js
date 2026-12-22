import { hashPassword, verifyPassword } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  const { username, currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 8 caracteres' });
  const store = await readStore();
  const user = store.users.find(u => u.username.toLowerCase() === String(username || '').trim().toLowerCase());
  if (!user || !user.active || !verifyPassword(String(currentPassword || ''), user.passwordHash)) {
    return res.status(401).json({ error: 'Usuario o contraseña actual incorrectos' });
  }
  user.passwordHash = hashPassword(String(newPassword));
  await writeStore(store);
  return res.status(200).json({ ok: true, message: 'Contraseña actualizada' });
}
