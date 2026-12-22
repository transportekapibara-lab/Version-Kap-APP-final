import { parse } from 'csv-parse/sync';
import { getSession, hasAdminAccess } from '../../lib/auth.js';
import { readStore, writeStore } from '../../lib/store.js';

const toNum = (v) => {
  const cleaned = String(v ?? '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, '')
    .replace(',', '.')
    .replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
};

const pick = (row, keys) => {
  for (const k of keys) {
    if (row[k] !== undefined && String(row[k]).trim() !== '') {
      return String(row[k]).trim();
    }
  }
  return '';
};

const parseTripDate = (fecha, hora) => {
  const rawDate = String(fecha || '').trim();
  const rawTime = String(hora || '').trim();
  if (!rawDate) return null;

  const embeddedTime = rawDate.match(/[ T](\d{1,2}:\d{2}(?::\d{2})?)(?:\s*(?:AM|PM))?$/i)?.[1];
  const time = rawTime || embeddedTime || '00:00:00';
  const normalizedTime = time.length === 5 ? `${time}:00` : time;

  // TrucksBook exports may use YYYY-MM-DD or the Argentine DD/MM/YYYY and
  // DD.MM.YYYY formats. Parse these explicitly instead of relying on the
  // Windows locale, which can otherwise turn old trips into today's date.
  const dateOnly = rawDate.split(/[ T]/, 1)[0];
  let match = dateOnly.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  let year, month, day;
  if (match) {
    [, year, month, day] = match;
  } else {
    match = dateOnly.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (match) [, day, month, year] = match;
  }

  if (year && month && day) {
    const [hours = '0', minutes = '0', seconds = '0'] = normalizedTime.split(':');
    const dt = new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds));
    if (dt.getFullYear() === Number(year) && dt.getMonth() === Number(month) - 1 && dt.getDate() === Number(day)
      && !Number.isNaN(dt.getTime())) return dt.toISOString();
  }

  const fallback = new Date(`${rawDate} ${normalizedTime}`);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const session = await getSession(req);
  if (!hasAdminAccess(session)) {
    return res.status(403).json({ error: 'Solo administradores pueden importar CSV' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const rawCsv = String(body.csvText || '').replace(/^\uFEFF/, '');
  if (!rawCsv.trim()) {
    return res.status(400).json({ error: 'CSV vacío' });
  }

  const firstLine = rawCsv.split(/\r?\n/)[0] || '';
  const delimiter =
    (firstLine.match(/;/g)?.length || 0) >= (firstLine.match(/,/g)?.length || 0) ? ';' : ',';

  const records = parse(rawCsv, {
    columns: true,
    skip_empty_lines: true,
    delimiter,
    relax_column_count: true,
    bom: true,
    trim: true
  });

  const baseId = Date.now();
  const imported = records.map((row, idx) => {
    const driver = pick(row, ['Nombre', 'driver', 'Driver', 'Conductor']) || 'Sin nombre';
    const trucksbookId = pick(row, ['TrucksBookID', 'trucksbook', 'TrucksBook']);
    const origin = pick(row, ['Desde', 'origin', 'Origin', 'Origen']) || '-';
    const destination = pick(row, ['Hasta', 'destination', 'Destino']) || '-';
    const km = toNum(pick(row, ['Distancia Aceptada', 'Distancia estimada', 'km', 'KM', 'Distance']));
    const maxSpeed = toNum(
      pick(row, ['Máxima velocidad alcanzada', 'maxSpeed', 'Max Speed', 'Velocidad'])
    );
    const fecha = pick(row, ['Fecha', 'date', 'Date']);
    const hora = pick(row, ['Hora', 'time', 'Time']);
    const lastTripAt = parseTripDate(fecha, hora);

    return {
      id: `${baseId}-${idx}`,
      driver,
      trucksbook: trucksbookId || driver,
      trucksbookId,
      origin,
      destination,
      km,
      maxSpeed,
      date: fecha ? `${fecha} ${hora}`.trim() : (lastTripAt ? lastTripAt.slice(0, 16).replace('T', ' ') : 'Sin fecha'),
      lastTripAt,
      banned: false
    };
  });

  const store = await readStore();
  store.trips = [...imported, ...store.trips];
  store.auditLogs.unshift({
    at: new Date().toISOString(),
    actor: session.username,
    action: 'IMPORT_CSV',
    detail: `${imported.length} filas (${body.filename || 'trucksbook.csv'})`
  });
  await writeStore(store);

  return res.status(200).json({ ok: true, rowsParsed: imported.length });
}