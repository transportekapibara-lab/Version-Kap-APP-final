import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { neon } from '@neondatabase/serverless';
import { hashPassword } from './auth.js';

const DESKTOP_DATA_DIR = process.env.TK_DATA_DIR || '';
const STORE_DIR = DESKTOP_DATA_DIR || os.tmpdir();
const STORE_FILE = path.join(STORE_DIR, 'kapibara-tk-store.json');
const DATABASE_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const sql = DATABASE_URL ? neon(DATABASE_URL) : null;
let schemaReady;

const DEFAULT_STORE = {
  config: { realLimit: 90, raceLimit: 100, inactiveDays: 1 },
  auditLogs: [], banned: [], trips: [], vehicles: [], assignments: [], maintenance: [], liveTokens: [], liveTelemetry: [], liveTrips: [],
  users: [
    { id: 'u-1', username: 'luciano', name: 'Luciano', role: 'OWNER', active: true, passwordHash: hashPassword('admin123') },
    { id: 'u-2', username: 'kapi', name: 'Kapi', role: 'ADMIN', active: true, passwordHash: hashPassword('kapi123') },
    { id: 'u-3', username: 'perty', name: 'Perty', role: 'MODERADOR', active: true, passwordHash: hashPassword('perty123') },
    { id: 'u-4', username: 'nico', name: 'Nico', role: 'MODERADOR', active: true, passwordHash: hashPassword('nico123') },
    { id: 'u-5', username: 'rey', name: 'Rey', role: 'MODERADOR', active: true, passwordHash: hashPassword('rey123') }
  ]
};

function clone(value) { return structuredClone(value); }
function normalize(value) {
  return {
    ...value,
    config: { ...DEFAULT_STORE.config, ...(value?.config || {}) },
    auditLogs: Array.isArray(value?.auditLogs) ? value.auditLogs : [],
    banned: Array.isArray(value?.banned) ? value.banned : [],
    trips: Array.isArray(value?.trips) ? value.trips : [],
    vehicles: Array.isArray(value?.vehicles) ? value.vehicles : [],
    assignments: Array.isArray(value?.assignments) ? value.assignments : [],
    maintenance: Array.isArray(value?.maintenance) ? value.maintenance : [],
    liveTokens: Array.isArray(value?.liveTokens) ? value.liveTokens : [],
    liveTelemetry: Array.isArray(value?.liveTelemetry) ? value.liveTelemetry : [],
    liveTrips: Array.isArray(value?.liveTrips) ? value.liveTrips : [],
    users: Array.isArray(value?.users) && value.users.length ? value.users : clone(DEFAULT_STORE.users)
  };
}
function readLocal() {
  try {
    if (!fs.existsSync(STORE_FILE)) { writeLocal(DEFAULT_STORE); return clone(DEFAULT_STORE); }
    return normalize(JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')));
  } catch (error) {
    console.error('[KAPIBARA] Error leyendo almacenamiento local:', error);
    throw error;
  }
}
function writeLocal(value) {
  fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
  const temp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(temp, STORE_FILE);
}
async function ensureSchema() {
  if (!sql) return;
  if (!schemaReady) schemaReady = (async () => {
    await sql`CREATE TABLE IF NOT EXISTS kapibara_state (id text PRIMARY KEY, payload jsonb NOT NULL, version bigint NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now())`;
    const existing = await sql`SELECT id FROM kapibara_state WHERE id = 'main'`;
    if (!existing.length) {
      await sql`INSERT INTO kapibara_state (id, payload, version) VALUES ('main', ${JSON.stringify(DEFAULT_STORE)}::jsonb, 1) ON CONFLICT (id) DO NOTHING`;
    }
  })().catch(error => { schemaReady = null; throw error; });
  await schemaReady;
}
export async function readStore() {
  // Vercel functions are ephemeral: never silently fall back to /tmp for app data.
  if (!sql && process.env.VERCEL) {
    throw new Error('Falta DATABASE_URL o POSTGRES_URL. Configurá Neon en las variables de entorno de Vercel.');
  }
  if (!sql) return readLocal();
  await ensureSchema();
  const rows = await sql`SELECT payload, version FROM kapibara_state WHERE id = 'main'`;
  if (!rows.length) throw new Error('No se pudo inicializar la base de datos KAPIBARA.');
  return { ...normalize(rows[0].payload), __version: Number(rows[0].version) };
}
export async function writeStore(nextStore) {
  // Vercel functions are ephemeral: never silently save data to temporary disk.
  if (!sql && process.env.VERCEL) {
    throw new Error('Falta DATABASE_URL o POSTGRES_URL. No se guardaron los cambios.');
  }
  if (!sql) { writeLocal(nextStore); return; }
  await ensureSchema();
  const expectedVersion = Number(nextStore.__version);
  if (!Number.isFinite(expectedVersion)) throw new Error('No se pudo verificar la versión de los datos. Volvé a cargar la pantalla.');
  const { __version, ...payload } = nextStore;
  const updated = await sql`UPDATE kapibara_state SET payload = ${JSON.stringify(normalize(payload))}::jsonb, version = version + 1, updated_at = now() WHERE id = 'main' AND version = ${expectedVersion} RETURNING version`;
  if (!updated.length) throw new Error('Otro usuario modificó KAPIBARA al mismo tiempo. Actualizá la pantalla e intentá nuevamente.');
}
export function isRemoteStore() { return Boolean(sql); }
