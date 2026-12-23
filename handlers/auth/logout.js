<<<<<<< HEAD
import { clearSessionCookie } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  clearSessionCookie(res);
  return res.status(200).json({ ok: true });
=======
import { clearSessionCookie } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  clearSessionCookie(res);
  return res.status(200).json({ ok: true });
>>>>>>> 3164a3e5d9cc9cf3afc33868f768f773e1c1e138
}