import { getSession } from '../../lib/auth.js';

export default async function handler(req, res) {
  const session = await getSession(req);
  if (!session) return res.status(200).json({ authenticated: false, user: null });
  return res.status(200).json({ authenticated: true, user: session });
}