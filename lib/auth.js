import { SignJWT, jwtVerify } from 'jose';
import crypto from 'node:crypto';

const COOKIE_NAME = 'tk_session';
const getSecret = () => {
  const secret = process.env.AUTH_SECRET;
  if (process.env.NODE_ENV === 'production' && (!secret || secret.length < 32)) {
    throw new Error('Falta AUTH_SECRET en las variables de entorno de Vercel (mínimo 32 caracteres).');
  }
  return new TextEncoder().encode(secret || 'solo-desarrollo-local-cambiar-esta-clave');
};

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, originalHex] = (stored || '').split(':');
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  return derived.length === original.length && crypto.timingSafeEqual(derived, original);
}

export async function createSessionCookie(res, payload) {
  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getSecret());

  const isProd = process.env.NODE_ENV === 'production';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${token}; HttpOnly; Path=/; Max-Age=604800; SameSite=Lax${isProd ? '; Secure' : ''}`
  );
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`);
}

export async function getSession(req) {
  const rawCookie = req.headers.cookie || '';
  const match = rawCookie.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;

  try {
    const { payload } = await jwtVerify(match[1], getSecret());
    return payload; // { username, name, role }
  } catch {
    return null;
  }
}

export function hasAdminAccess(session) {
  return Boolean(session && ['OWNER', 'ADMIN'].includes(String(session.role || '').toUpperCase()));
}