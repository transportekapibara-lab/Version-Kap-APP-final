<<<<<<< HEAD
import { getSession } from '../../lib/auth.js';

export default async function handler(req, res) {
  const session = await getSession(req);
  if (!session) return res.status(200).json({ authenticated: false, user: null });
  return res.status(200).json({ authenticated: true, user: session });
=======
import { getSession } from '../../lib/auth.js';

export default async function handler(req, res) {
  const session = await getSession(req);
  if (!session) return res.status(200).json({ authenticated: false, user: null });
  return res.status(200).json({ authenticated: true, user: session });
>>>>>>> 3164a3e5d9cc9cf3afc33868f768f773e1c1e138
}