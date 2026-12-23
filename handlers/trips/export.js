import { getSession, hasAdminAccess } from '../../lib/auth.js';
import { readStore } from '../../lib/store.js';

function csvCell(value) {
  const text = String(value ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const session = await getSession(req);
  if (!hasAdminAccess(session)) {
    return res.status(403).json({ error: 'Solo administradores pueden exportar CSV' });
  }

  const store = await readStore();
  const headers = [
    'Nombre', 'TrucksBookID', 'Desde', 'Hasta',
    'Distancia Aceptada', 'Máxima velocidad alcanzada', 'Fecha', 'Hora'
  ];
  const rows = (Array.isArray(store.trips) ? store.trips : []).map(trip => {
    const dateText = String(trip.date || '').trim();
    const timeMatch = dateText.match(/[ T](\d{1,2}:\d{2}(?::\d{2})?)$/);
    const hora = timeMatch?.[1] || '';
    const fecha = hora ? dateText.slice(0, timeMatch.index).trim() : dateText;
    return [
      trip.driver, trip.trucksbookId || trip.trucksbook, trip.origin, trip.destination,
      trip.km, trip.maxSpeed, fecha, hora
    ].map(csvCell).join(';');
  });

  const csv = '\uFEFF' + [headers.map(csvCell).join(';'), ...rows].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="transporte-kapibara-viajes.csv"');
  return res.status(200).send(csv);
}
