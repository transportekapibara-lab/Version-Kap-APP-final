import adminAction from '../handlers/admin/action.js';
import adminUsers from '../handlers/admin/users.js';
import changePassword from '../handlers/auth/change-password.js';
import login from '../handlers/auth/login.js';
import register from '../handlers/auth/register.js';
import logout from '../handlers/auth/logout.js';
import me from '../handlers/auth/me.js';
import fleet from '../handlers/fleet/index.js';
import fleetLive from '../handlers/fleet/live.js';
import tripsExport from '../handlers/trips/export.js';
import tripsImport from '../handlers/trips/import.js';
import trips from '../handlers/trips/index.js';
import users from '../handlers/users/index.js';

const ROUTES = new Map([
  ['admin/action', adminAction],
  ['admin/users', adminUsers],
  ['auth/change-password', changePassword],
  ['auth/login', login],
  ['auth/register', register],
  ['auth/logout', logout],
  ['auth/me', me],
  ['fleet', fleet],
  ['fleet/index', fleet],
  ['fleet/live', fleetLive],
  ['trips', trips],
  ['trips/index', trips],
  ['trips/export', tripsExport],
  ['trips/import', tripsImport],
  ['users', users],
  ['users/index', users]
]);

function getRoute(req) {
  const queryRoute = req?.query?.__route;
  if (Array.isArray(queryRoute)) return queryRoute.join('/');
  if (typeof queryRoute === 'string' && queryRoute.trim()) return queryRoute;

  const requestUrl = new URL(req.url || '/', `https://${req.headers?.host || 'localhost'}`);
  return requestUrl.searchParams.get('__route') || '';
}

function mergeQuery(req) {
  // Vercel normally supplies req.query already. Merge the rewritten URL's query
  // values as a fallback so legacy handlers keep seeing e.g. ?mode=ALL.
  const requestUrl = new URL(req.url || '/', `https://${req.headers?.host || 'localhost'}`);
  const fromUrl = Object.fromEntries(requestUrl.searchParams.entries());
  const current = req.query && typeof req.query === 'object' ? req.query : {};
  const merged = { ...fromUrl, ...current };
  delete merged.__route;
  try {
    req.query = merged;
  } catch {
    // If the platform exposes a read-only query property, existing values remain usable.
  }
}

export default async function handler(req, res) {
  try {
    const route = decodeURIComponent(String(getRoute(req) || ''))
      .replace(/^\/+|\/+$/g, '')
      .replace(/\/+/g, '/')
      .toLowerCase();
    const routeHandler = ROUTES.get(route);

    if (!routeHandler) {
      return res.status(404).json({ error: 'Ruta API no encontrada.', route });
    }

    mergeQuery(req);
    return await routeHandler(req, res);
  } catch (error) {
    console.error('[KAPIBARA API ROUTER]', error);
    return res.status(500).json({ error: 'Error interno del servidor.' });
  }
}
