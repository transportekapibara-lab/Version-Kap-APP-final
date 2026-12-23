const $f = id => document.getElementById(id);
const fleet = { vehicles:[], assignments:[], maintenance:[], drivers:[], liveTelemetry:[], liveTokens:[], liveTrips:[], user:null };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Number(n||0).toLocaleString('es-AR');
const isFleetAdmin = () => ['OWNER','ADMIN'].includes(String(fleet.user?.role||'').toUpperCase());
const say = msg => { const el=$f('fleetMessage'); if(el) el.textContent=msg; };
const setHtml = (id, html) => { const el=$f(id); if(el) el.innerHTML=html; };

async function api(action,payload={}) {
  const res=await fetch('/api/fleet',{method:action?'POST':'GET',credentials:'include',headers:action?{'Content-Type':'application/json'}:{},body:action?JSON.stringify({action,payload}):undefined});
  const data=await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(data.error||`Error HTTP ${res.status}`);
  return data;
}
function statusLabel(v) {
  return ({DISPONIBLE:'Disponible',ASIGNADO:'Asignado',EN_SERVICIO:'En mantenimiento',FUERA_SERVICIO:'Fuera de servicio'})[v]||v;
}
function renderLiveTracking() {
  const live = fleet.liveTelemetry || [];
  const online = live.filter(x => x.online);
  const driving = online.filter(x => x.liveStatus === 'EN_RUTA');
  const paused = online.filter(x => x.liveStatus === 'PAUSADO');
  const kpis = [
    ['TRANSMITIENDO', online.length],
    ['EN RUTA', driving.length],
    ['PAUSADOS', paused.length],
    ['DESCONECTADOS', live.length - online.length]
  ];
  setHtml('fleetLiveKpis', kpis.map(([label,value]) => `<div class="card kpi"><small>${label}</small><strong>${fmt(value)}</strong></div>`).join(''));
  const statusText = { EN_RUTA:'En ruta', PAUSADO:'Pausado', EN_JUEGO:'En juego', DESCONECTADO:'Desconectado' };
  const statusClass = { EN_RUTA:'pill-active', PAUSADO:'pill-banned', EN_JUEGO:'badge-muted', DESCONECTADO:'pill-inactive' };
  const since = value => value ? new Date(value).toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}) : 'Sin señal';
  const coordinate = value => Number.isFinite(Number(value)) ? Number(value).toLocaleString('es-AR',{maximumFractionDigits:0}) : '—';
  const gridHtml = live.length ? live.map(item => {
    const truckName = [item.truck?.make,item.truck?.model].filter(Boolean).join(' ') || 'Camión no identificado';
    const route = [item.job?.sourceCity,item.job?.destinationCity].filter(Boolean).join(' → ') || 'Sin viaje activo';
    const pos = item.position || {};
    const location = pos.x != null && pos.z != null ? `X ${coordinate(pos.x)} · Z ${coordinate(pos.z)}` : 'Posición no disponible';
    const speed = item.online ? `${fmt(Math.round(Number(item.truck?.speedKmh)||0))} km/h` : '—';
    const age = item.online ? 'Señal activa' : `Última señal: ${since(item.lastSeenAt)}`;
    const trip = item.tripSummary || {};
    const raceLabel = trip.race ? `<span class="pill pill-banned">CARRERA · +${fmt(trip.raceLimitKmh || 100)} km/h</span>` : '';
    return `<article class="fleet-live-card">
      <div class="fleet-live-top"><div><h4>${esc(item.driver)}</h4><div class="muted">${esc(truckName)}</div></div><span class="pill ${statusClass[item.liveStatus]||'badge-muted'}">${esc(statusText[item.liveStatus]||item.liveStatus||'Sin estado')}</span></div>
      ${raceLabel}
      <div class="fleet-live-line"><span>Velocidad actual</span><b>${speed}</b></div>
      <div class="fleet-live-line"><span>Velocidad máxima del viaje</span><b>${trip.maxSpeedKmh != null ? `${fmt(Math.round(trip.maxSpeedKmh))} km/h` : '—'}</b></div>
      <div class="fleet-live-line"><span>Km recorridos</span><b>${trip.kmTraveled != null ? `${fmt(Number(trip.kmTraveled).toFixed(1))} km` : '—'}</b></div>
      <div class="fleet-live-line"><span>Km restantes</span><b>${trip.remainingDistanceKm != null ? `${fmt(Number(trip.remainingDistanceKm).toFixed(1))} km` : '—'}</b></div>
      <div class="fleet-live-line"><span>Distancia planificada</span><b>${trip.plannedDistanceKm ? `${fmt(trip.plannedDistanceKm)} km` : '—'}</b></div>
      <div class="fleet-live-line"><span>Viaje</span><b>${esc(route)}</b></div>
      <div class="fleet-live-line"><span>Carga</span><b>${esc(item.job?.cargo||'—')}</b></div>
      <div class="fleet-live-line"><span>Coordenadas Ceibo (m)</span><b>${esc(location)}</b></div>
      <div class="fleet-live-line"><span>Combustible</span><b>${item.online && item.truck?.fuel != null ? `${fmt(Math.round(item.truck.fuel))} L` : '—'}</b></div>
      <p class="muted">${esc(age)} · ${esc(since(item.lastSeenAt))}</p>
    </article>`;
  }).join('') : '<p class="muted">Todavía no hay conductores transmitiendo. Cada conductor debe instalar el plugin comunitario de telemetría SCS y ejecutar KAPIBARA LIVE mientras juega.</p>';
  setHtml('fleetLiveGrid', gridHtml);

  const updated = $f('fleetLiveUpdated');
  if (updated) updated.textContent = `Consultado ${new Date().toLocaleTimeString('es-AR')}`;
  renderLiveTripHistory();
  renderCeiboMap();

  const pairingPanel = $f('livePairingPanel');
  if (pairingPanel) pairingPanel.classList.toggle('hidden', !isFleetAdmin());
  const pairDriver = $f('livePairDriver');
  if (pairDriver) {
    const current = pairDriver.value;
    pairDriver.innerHTML = fleet.drivers.map(d => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join('') || '<option value="">No hay conductores en el padrón</option>';
    if (fleet.drivers.some(d => d.name === current)) pairDriver.value = current;
  }
  const tokens = fleet.liveTokens || [];
  const tokenList = $f('liveTokensList');
  if (tokenList) tokenList.innerHTML = tokens.length ? `<h4>Vinculaciones</h4>${tokens.map(t => `<div class="live-token-row"><span><strong>${esc(t.driver)}</strong><br><small class="muted">${t.revokedAt?'Revocada':t.lastSeenAt?`Última señal ${esc(since(t.lastSeenAt))}`:'Pendiente de conexión'}</small></span><span>${t.active?'<span class="pill pill-active">Activa</span>':'<span class="pill pill-inactive">Revocada</span>'} ${t.active?`<button class="btn btn-danger" data-revoke-live="${esc(t.id)}">Revocar</button>`:''}</span></div>`).join('')}` : '<p class="muted">Todavía no hay códigos emitidos.</p>';
}

function renderLiveTripHistory() {
  const trips = [...(fleet.liveTrips || [])].sort((a,b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0));
  const byDriver = new Map();
  for (const trip of trips) {
    const key = String(trip.driver || '').trim().toLowerCase();
    if (!key) continue;
    const row = byDriver.get(key) || { driver:trip.driver, km:0, trips:0, races:0, active:0 };
    row.km += Number(trip.km ?? trip.kmTraveled) || 0;
    if (trip.status === 'EN_CURSO') row.active += 1;
    else { row.trips += 1; if (trip.race || trip.mode === 'CARRERA') row.races += 1; }
    byDriver.set(key,row);
  }
  const stats = [...byDriver.values()].sort((a,b) => b.km-a.km);
  setHtml('liveDriverStats', stats.length ? `<div class="table-wrap"><table><thead><tr><th>CONDUCTOR</th><th>KM TELEMETRÍA</th><th>VIAJES FINALIZADOS</th><th>CARRERAS</th><th>EN CURSO</th></tr></thead><tbody>${stats.map(x => `<tr><td><strong>${esc(x.driver)}</strong></td><td class="cyan"><strong>${fmt(x.km.toFixed(1))} km</strong></td><td>${fmt(x.trips)}</td><td class="${x.races?'amber':''}">${fmt(x.races)}</td><td>${fmt(x.active)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Todavía no hay kilómetros registrados por telemetría.</p>');

  const logEl = $f('liveTripLog');
  if (!logEl) return;
  const rows = trips.slice(0,40);
  logEl.innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>CONDUCTOR</th><th>RECORRIDO</th><th>KM</th><th>VEL. MÁX.</th><th>ESTADO</th><th>INICIO / FIN</th><th>DETALLES</th></tr></thead><tbody>${rows.map(t => {
    const route = `${t.sourceCity || '-'} → ${t.destinationCity || '-'}`;
    const race = Boolean(t.race || t.mode === 'CARRERA');
    const status = t.status === 'EN_CURSO' ? 'EN CURSO' : t.status === 'ENTREGADO' ? 'ENTREGADO' : t.status === 'CANCELADO' ? 'CANCELADO' : t.status === 'INTERRUMPIDO' ? 'INTERRUMPIDO' : 'FINALIZADO';
    const events = (t.events || []).slice(-100).map(e => `<li><strong>${esc(new Date(e.at).toLocaleString('es-AR'))}</strong> · ${esc(e.type)} · ${esc(e.detail)}${e.speedKmh != null ? ` · ${fmt(e.speedKmh)} km/h` : ''}</li>`).join('');
    const samples = (t.samples || []).slice(-100).map(x => `<tr><td>${esc(new Date(x.at).toLocaleString('es-AR'))}</td><td>${fmt(x.speedKmh)} km/h</td><td>${fmt(x.kmTraveled)} km</td><td>${fmt(x.remainingDistanceKm)} km</td><td>${fmt(x.fuel)} L</td><td>${x.position?.x != null ? `X ${fmt(x.position.x)} / Z ${fmt(x.position.z)}` : '—'}</td></tr>`).join('');
    const detail = `<details class="live-trip-details"><summary>Ver bitácora (${(t.events||[]).length} eventos · ${(t.samples||[]).length} muestras)</summary><div><p><strong>Carga:</strong> ${esc(t.cargo||'—')} · <strong>Camión:</strong> ${esc([t.truck?.make,t.truck?.model].filter(Boolean).join(' ')||'—')}</p><p><strong>Empresas:</strong> ${esc(t.sourceCompany||'—')} → ${esc(t.destinationCompany||'—')} · <strong>Distancia planificada:</strong> ${fmt(t.plannedDistanceKm)} km · <strong>Odómetro inicial/final:</strong> ${fmt(t.startOdometer)} / ${fmt(t.endOdometer)} km</p><p><strong>Excesos registrados:</strong> ${(t.speedEvents||[]).length} · <strong>Límite:</strong> ${fmt(t.raceLimitKmh || 100)} km/h</p><h5>Eventos</h5><ul>${events || '<li>Sin eventos adicionales.</li>'}</ul><h5>Muestras de telemetría</h5><div class="table-wrap"><table><thead><tr><th>FECHA</th><th>VELOCIDAD</th><th>KM RECORRIDOS</th><th>KM RESTANTES</th><th>COMBUSTIBLE</th><th>POSICIÓN</th></tr></thead><tbody>${samples || '<tr><td colspan="6">Sin muestras.</td></tr>'}</tbody></table></div></div></details>`;
    return `<tr><td>${esc(t.driver)}</td><td>${esc(route)}</td><td class="cyan">${fmt(t.km ?? t.kmTraveled)} km</td><td class="${race?'amber':'green'}">${fmt(t.maxSpeedKmh)} km/h</td><td><span class="pill ${race?'pill-banned':t.status==='EN_CURSO'?'pill-active':'badge-muted'}">${race?'CARRERA':status}</span></td><td>${esc(t.startedAt ? new Date(t.startedAt).toLocaleString('es-AR') : '—')}<br><small>${t.endedAt ? esc(new Date(t.endedAt).toLocaleString('es-AR')) : 'En curso'}</small></td><td>${detail}</td></tr>`;
  }).join('')}</tbody></table></div>` : '<p class="muted">Los viajes aparecerán cuando un conductor inicie una ruta con telemetría.</p>';
}

function renderFleet() {
  const admin = isFleetAdmin();
  const vehicles = fleet.vehicles || [];
  const activeAssignments = (fleet.assignments || []).filter(a => !a.endedAt);

  setHtml('fleetKpis', [
    ['CAMIONES REGISTRADOS', vehicles.length],
    ['DISPONIBLES', vehicles.filter(v => v.status === 'DISPONIBLE').length],
    ['ASIGNADOS', activeAssignments.length],
    ['MANTENIMIENTOS ABIERTOS', (fleet.maintenance || []).filter(m => m.status !== 'COMPLETADO').length]
  ].map(([label,value]) => `<div class="card kpi"><small>${label}</small><strong>${fmt(value)}</strong></div>`).join(''));

  for (const id of ['vehicleForm','assignmentForm','maintenanceForm','livePairingForm']) {
    const form = $f(id);
    if (form) form.classList.toggle('hidden', !admin);
  }

  const available = vehicles.filter(v => v.status !== 'FUERA_SERVICIO' && !activeAssignments.some(a => a.vehicleId === v.id));
  setHtml('assignVehicle', available.map(v => `<option value="${esc(v.id)}">${esc(v.name)} · ${esc(v.brand)} ${esc(v.model)}</option>`).join('') || '<option value="">No hay camiones disponibles</option>');
  setHtml('maintenanceVehicle', vehicles.map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('') || '<option value="">Registrá un camión primero</option>');
  setHtml('assignDriver', fleet.drivers.map(d => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join('') || '<option value="">No hay conductores</option>');

  setHtml('fleetVehicles', vehicles.length ? `<div class="fleet-vehicle-grid">${vehicles.map(v => {
    const a = activeAssignments.find(x => x.vehicleId === v.id);
    const last = (fleet.maintenance || []).find(m => m.vehicleId === v.id);
    return `<article class="fleet-vehicle">
      <div class="fleet-vehicle-top"><span class="fleet-truck-icon">🚛</span><span class="pill ${v.status==='FUERA_SERVICIO'?'pill-inactive':'pill-active'}">${esc(statusLabel(v.status))}</span></div>
      <h3>${esc(v.name)}</h3><strong>${esc(v.brand)} ${esc(v.model)}</strong>
      <p class="muted">${esc(v.plate||'Sin patente')} · ${esc(v.color||'Sin configuración')}</p>
      <div class="fleet-vehicle-meta"><span>Kilometraje</span><b>${fmt(v.odometer)} km</b></div>
      <div class="fleet-vehicle-meta"><span>Conductor</span><b>${esc(a?.driver||'Sin asignar')}</b></div>
      <div class="fleet-vehicle-meta"><span>Último mantenimiento</span><b>${esc(last?.date||'Sin registros')}</b></div>
      ${v.notes?`<p class="muted">${esc(v.notes)}</p>`:''}
      ${admin?`<div class="actions fleet-actions">${a?`<button class="btn btn-amber" data-unassign="${esc(a.id)}">Liberar camión</button>`:''}
      <button class="btn btn-secondary" data-status="${esc(v.id)}" data-next="${v.status==='FUERA_SERVICIO'?'DISPONIBLE':'FUERA_SERVICIO'}">${v.status==='FUERA_SERVICIO'?'Habilitar':'Fuera de servicio'}</button>
      <button class="btn btn-danger" data-delete-vehicle="${esc(v.id)}">Eliminar</button></div>`:''}
    </article>`;
  }).join('')}</div>` : '<p class="muted">Todavía no hay camiones registrados. Agregá el primero desde el formulario.</p>');

  const history = fleet.assignments || [];
  setHtml('fleetAssignments', history.length ? `<div class="table-wrap"><table><thead><tr><th>CAMIÓN</th><th>CONDUCTOR</th><th>DESDE</th><th>HASTA</th><th>ESTADO</th></tr></thead><tbody>${history.map(a => `<tr><td>${esc(a.vehicleName)}</td><td>${esc(a.driver)}</td><td>${new Date(a.assignedAt).toLocaleString('es-AR')}</td><td>${a.endedAt?new Date(a.endedAt).toLocaleString('es-AR'):'-'}</td><td><span class="pill ${a.endedAt?'pill-inactive':'pill-active'}">${a.endedAt?'Finalizada':'Activa'}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Sin asignaciones registradas.</p>');

  setHtml('fleetMaintenance', (fleet.maintenance || []).length ? `<div class="table-wrap"><table><thead><tr><th>FECHA</th><th>CAMIÓN</th><th>TIPO</th><th>DESCRIPCIÓN</th><th>KM</th><th>ESTADO</th>${admin?'<th>ACCIÓN</th>':''}</tr></thead><tbody>${fleet.maintenance.map(m => `<tr><td>${esc(m.date)}</td><td>${esc(m.vehicleName)}</td><td>${esc(m.type)}</td><td>${esc(m.description)}</td><td>${fmt(m.odometer)}</td><td>${esc(m.status)}</td>${admin?`<td><select data-maintenance-status="${esc(m.id)}"><option ${m.status==='REGISTRADO'?'selected':''}>REGISTRADO</option><option ${m.status==='EN_PROCESO'?'selected':''}>EN_PROCESO</option><option ${m.status==='COMPLETADO'?'selected':''}>COMPLETADO</option></select></td>`:''}</tr>`).join('')}</tbody></table></div>` : '<p class="muted">No hay mantenimientos cargados.</p>');

  const stats = vehicles.map(v => {
    const assignments = (fleet.assignments || []).filter(a => a.vehicleId === v.id);
    const km = (fleet.trips || []).filter(t => t.source !== 'TELEMETRIA' && assignments.some(a => String(t.driver||'').toLowerCase() === a.driver.toLowerCase() && new Date(t.lastTripAt||t.date||0).getTime() >= new Date(a.assignedAt).getTime() && (!a.endedAt || new Date(t.lastTripAt||t.date||0).getTime() <= new Date(a.endedAt).getTime()))).reduce((sum,t) => sum + (Number(t.km)||0), 0);
    return { v, km, assignments: assignments.length };
  });
  setHtml('fleetStats', stats.length ? `<div class="table-wrap"><table><thead><tr><th>CAMIÓN</th><th>ASIGNACIONES HISTÓRICAS</th><th>KM EN PERÍODOS ASIGNADOS*</th><th>KM REGISTRADOS EN FICHA</th></tr></thead><tbody>${stats.map(s => `<tr><td>${esc(s.v.name)}</td><td>${s.assignments}</td><td class="cyan">${fmt(s.km)} km</td><td>${fmt(s.v.odometer)} km</td></tr>`).join('')}</tbody></table></div><p class="muted">*Estimación basada en viajes importados y períodos de asignación. No es telemetría en tiempo real.</p>` : '<p class="muted">Las estadísticas aparecerán cuando registres vehículos.</p>');

  renderLiveTracking();
}

async function refreshFleet() {
  try {
    const me = await (await fetch('/api/auth/me',{credentials:'include'})).json();
    fleet.user = me.authenticated ? me.user : null;
    if (!fleet.user) { say('Iniciá sesión para consultar la flota.'); return; }
    const [data,trips] = await Promise.all([api(), fetch('/api/trips?mode=ALL').then(r=>r.json()).catch(()=>({}))]);
    fleet.vehicles = data.vehicles || [];
    fleet.assignments = data.assignments || [];
    fleet.maintenance = data.maintenance || [];
    fleet.liveTelemetry = data.liveTelemetry || [];
    fleet.liveTokens = data.liveTokens || [];
    fleet.liveTrips = data.liveTrips || [];
    fleet.drivers = trips.drivers || [];
    fleet.trips = trips.trips || [];
    say('');
    renderFleet();
  } catch(e) { say(e.message); }
}

$f('vehicleForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const p = Object.fromEntries(new FormData(e.currentTarget));
  try { await api('CREATE_VEHICLE',p); e.currentTarget.reset(); say('Vehículo registrado correctamente.'); await refreshFleet(); } catch(err){say(err.message);}
});
$f('assignmentForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const p = Object.fromEntries(new FormData(e.currentTarget));
  try { await api('ASSIGN',p); say('Camión asignado correctamente.'); await refreshFleet(); } catch(err){say(err.message);}
});
$f('livePairingForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const driver = $f('livePairDriver')?.value;
  if (!driver) { say('No hay un conductor seleccionado.'); return; }
  try {
    const result = await api('CREATE_LIVE_TOKEN',{driver});
    const box = $f('livePairingResult');
    if (box) {
      box.classList.remove('hidden');
      box.innerHTML = `<div class="live-token-result"><strong>Código de vinculación para ${esc(result.driver)}</strong><p>Copialo y compartilo con ese conductor. Por seguridad, no volverá a mostrarse.</p><code id="newLiveToken">${esc(result.token)}</code><button type="button" class="btn btn-info" id="copyLiveToken">Copiar código</button></div>`;
    }
    say('Código creado. El anterior código de este conductor quedó revocado.');
    await refreshFleet();
  } catch(err) { say(err.message); }
});
$f('maintenanceForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const p = Object.fromEntries(new FormData(e.currentTarget));
  try { await api('ADD_MAINTENANCE',p); e.currentTarget.reset(); say('Mantenimiento registrado.'); await refreshFleet(); } catch(err){say(err.message);}
});
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.id === 'copyLiveToken') { const token = $f('newLiveToken')?.textContent || ''; await navigator.clipboard.writeText(token); say('Código copiado.'); return; }
    if (b.dataset.revokeLive && confirm('¿Revocar el código de este conductor?')) { await api('REVOKE_LIVE_TOKEN',{id:b.dataset.revokeLive}); $f('livePairingResult')?.classList.add('hidden'); say('Código revocado.'); await refreshFleet(); return; }
    if (b.dataset.unassign) { const notes = prompt('Observación de cierre (opcional):') || ''; await api('UNASSIGN',{assignmentId:b.dataset.unassign,notes}); await refreshFleet(); }
    if (b.dataset.deleteVehicle && confirm('¿Eliminar este camión? Esta acción no se puede deshacer.')) { await api('DELETE_VEHICLE',{id:b.dataset.deleteVehicle}); await refreshFleet(); }
    if (b.dataset.status) { await api('UPDATE_VEHICLE',{id:b.dataset.status,status:b.dataset.next}); await refreshFleet(); }
  } catch(err) { say(err.message); }
});
document.addEventListener('change', async e => {
  if (e.target.matches('[data-maintenance-status]')) {
    try { await api('UPDATE_MAINTENANCE',{id:e.target.dataset.maintenanceStatus,status:e.target.value}); await refreshFleet(); }
    catch(err){say(err.message);}
  }
});
$f('fleetRefresh')?.addEventListener('click', refreshFleet);
document.querySelectorAll('.tab[data-tab="fleet"]').forEach(btn => btn.addEventListener('click', () => { $f('fleetWorkspace')?.classList.remove('hidden'); refreshFleet(); }));
document.querySelectorAll('.tab:not([data-tab="fleet"])').forEach(btn => btn.addEventListener('click', () => { $f('fleetWorkspace')?.classList.add('hidden'); }));
$f('btnAdminPanel')?.addEventListener('click', () => $f('fleetWorkspace')?.classList.add('hidden'));

setInterval(() => { if (!$f('fleetWorkspace')?.classList.contains('hidden') && document.visibilityState === 'visible') refreshFleet(); }, 10000);

// --- Ceibo map image + affine calibration (X/Z world coordinates -> image pixels) ---
const CEIBO_KEY = 'kapibara.ceibo-map.v1';
const ceibo = { imageData:'', image:null, points:[], transform:null, selectedPixel:null };

function setCeiboStatus(message, isError=false) {
  const el = $f('ceiboMapStatus');
  if (el) { el.textContent = message; el.style.color = isError ? '#fca5a5' : ''; }
}
function persistCeibo() {
  try {
    localStorage.setItem(CEIBO_KEY, JSON.stringify({ imageData:ceibo.imageData, points:ceibo.points, transform:ceibo.transform }));
    return true;
  } catch {
    setCeiboStatus('No se pudo guardar la imagen en este equipo. Probá con una captura de menor resolución.', true);
    return false;
  }
}
function restoreCeibo() {
  try {
    const saved = JSON.parse(localStorage.getItem(CEIBO_KEY) || '{}');
    ceibo.imageData = saved.imageData || '';
    ceibo.points = Array.isArray(saved.points) ? saved.points : [];
    ceibo.transform = saved.transform || null;
    if (ceibo.imageData) {
      const image = new Image();
      image.onload = () => { ceibo.image=image; renderCeiboMap(); updateCeiboPointList(); setCeiboStatus(ceibo.transform ? 'Mapa Ceibo cargado y calibrado en este equipo.' : 'Mapa cargado. Faltan tres puntos para calibrarlo.'); };
      image.onerror = () => setCeiboStatus('No se pudo abrir la imagen guardada. Volvé a cargarla.', true);
      image.src = ceibo.imageData;
    }
  } catch { setCeiboStatus('Cargá una imagen del mapa Ceibo para comenzar.'); }
}
function solve3x3(matrix, values) {
  const a = matrix.map((row,i) => [...row, values[i]]);
  for (let col=0; col<3; col++) {
    let pivot=col;
    for (let row=col+1; row<3; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot=row;
    if (Math.abs(a[pivot][col]) < 1e-10) throw new Error('Los tres puntos están alineados o demasiado juntos. Elegí otros puntos.');
    [a[col],a[pivot]]=[a[pivot],a[col]];
    const divisor=a[col][col];
    for (let j=col; j<4; j++) a[col][j]/=divisor;
    for (let row=0; row<3; row++) {
      if (row===col) continue;
      const factor=a[row][col];
      for (let j=col; j<4; j++) a[row][j]-=factor*a[col][j];
    }
  }
  return [a[0][3],a[1][3],a[2][3]];
}
function calibrateCeibo() {
  if (!ceibo.image) { setCeiboStatus('Primero cargá una imagen del mapa Ceibo.', true); return; }
  if (ceibo.points.length < 3) { setCeiboStatus(`Faltan ${3-ceibo.points.length} punto(s) de referencia.`, true); return; }
  const p = ceibo.points.slice(0,3);
  const matrix = p.map(point => [point.x,point.z,1]);
  try {
    const u = solve3x3(matrix, p.map(point => point.u));
    const v = solve3x3(matrix, p.map(point => point.v));
    ceibo.transform = { a:u[0],b:u[1],c:u[2],d:v[0],e:v[1],f:v[2] };
    persistCeibo();
    setCeiboStatus('Mapa calibrado. Las posiciones en vivo ya pueden ubicarse sobre la imagen.');
    renderCeiboMap();
  } catch(error) { setCeiboStatus(error.message, true); }
}
function worldToPixel(x,z) {
  const t = ceibo.transform;
  if (!t) return null;
  return { u:t.a*x+t.b*z+t.c, v:t.d*x+t.e*z+t.f };
}
function drawCeiboTruck(ctx, item) {
  const pos = item.position || {};
  if (!Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.z))) return;
  const point = worldToPixel(Number(pos.x), Number(pos.z));
  if (!point || point.u<0 || point.v<0 || point.u>ctx.canvas.width || point.v>ctx.canvas.height) return;
  const scale = Math.max(1, Math.min(ctx.canvas.width, ctx.canvas.height)/900);
  ctx.save();
  ctx.translate(point.u, point.v);
  ctx.fillStyle = item.online ? '#22c55e' : '#ef4444';
  ctx.strokeStyle = '#06101d'; ctx.lineWidth = 2.5*scale;
  ctx.beginPath(); ctx.arc(0,0,8*scale,0,Math.PI*2); ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.save(); ctx.font = `bold ${12*scale}px system-ui`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const label = String(item.driver||'Conductor').slice(0,22);
  ctx.lineWidth = 3*scale; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.fillStyle = '#fff';
  ctx.strokeText(label, point.u+12*scale, point.v-11*scale); ctx.fillText(label, point.u+12*scale, point.v-11*scale); ctx.restore();
}
function renderCeiboMap() {
  const canvas = $f('ceiboMapCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ceibo.image) {
    canvas.width=1200; canvas.height=420; ctx.fillStyle='#07111f'; ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#9fb2c9'; ctx.font='24px system-ui'; ctx.textAlign='center';
    ctx.fillText('Cargá una captura de vista superior del mapa Ceibo',canvas.width/2,canvas.height/2-12);
    ctx.font='15px system-ui'; ctx.fillText('Luego calibrá tres puntos usando X/Z del agente KAPIBARA LIVE',canvas.width/2,canvas.height/2+24);
    return;
  }
  if (canvas.width!==ceibo.image.naturalWidth || canvas.height!==ceibo.image.naturalHeight) {
    canvas.width=ceibo.image.naturalWidth; canvas.height=ceibo.image.naturalHeight;
  }
  ctx.clearRect(0,0,canvas.width,canvas.height); ctx.drawImage(ceibo.image,0,0);
  ceibo.points.forEach((p,index) => {
    ctx.save(); ctx.fillStyle='#f59e0b'; ctx.strokeStyle='#111827'; ctx.lineWidth=Math.max(2,canvas.width/700);
    ctx.beginPath(); ctx.arc(p.u,p.v,7,0,Math.PI*2); ctx.fill(); ctx.stroke();
    ctx.fillStyle='#111827'; ctx.font=`bold ${Math.max(12,canvas.width/90)}px system-ui`; ctx.textAlign='center'; ctx.textBaseline='middle'; ctx.fillText(String(index+1),p.u,p.v); ctx.restore();
  });
  if (ceibo.selectedPixel) {
    const p=ceibo.selectedPixel, r=Math.max(10,canvas.width/65);
    ctx.save(); ctx.strokeStyle='#38bdf8'; ctx.lineWidth=Math.max(2,canvas.width/700);
    ctx.beginPath(); ctx.arc(p.u,p.v,r,0,Math.PI*2); ctx.moveTo(p.u-r*1.4,p.v); ctx.lineTo(p.u+r*1.4,p.v); ctx.moveTo(p.u,p.v-r*1.4); ctx.lineTo(p.u,p.v+r*1.4); ctx.stroke(); ctx.restore();
  }
  if (ceibo.transform) (fleet.liveTelemetry||[]).filter(item=>item.online).forEach(item=>drawCeiboTruck(ctx,item));
}
function updateCeiboPointList() {
  const el = $f('ceiboPointsList'); if (!el) return;
  el.innerHTML = ceibo.points.length ? ceibo.points.map((p,i)=>`<span class="ceibo-point-chip">P${i+1}: X ${fmt(Math.round(p.x))} · Z ${fmt(Math.round(p.z))}</span>`).join('') : '<span class="muted">Todavía no hay puntos guardados.</span>';
}
$f('ceiboMapFile')?.addEventListener('change', event => {
  const file = event.target.files?.[0]; if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { setCeiboStatus('Formato no admitido. Usá PNG, JPG o WebP.',true); return; }
  const reader = new FileReader();
  reader.onload = () => {
    const original = new Image();
    original.onload = () => {
      const maxSide=2000, ratio=Math.min(1,maxSide/Math.max(original.naturalWidth,original.naturalHeight));
      const tmp=document.createElement('canvas'); tmp.width=Math.round(original.naturalWidth*ratio); tmp.height=Math.round(original.naturalHeight*ratio);
      tmp.getContext('2d').drawImage(original,0,0,tmp.width,tmp.height);
      ceibo.imageData=tmp.toDataURL('image/jpeg',0.86); ceibo.points=[]; ceibo.transform=null; ceibo.selectedPixel=null;
      const img=new Image(); img.onload=()=>{ceibo.image=img;persistCeibo();updateCeiboPointList();renderCeiboMap();setCeiboStatus('Imagen cargada. Elegí tres puntos bien separados para calibrar.');}; img.src=ceibo.imageData;
    };
    original.onerror = () => setCeiboStatus('No se pudo leer la imagen seleccionada.',true);
    original.src = reader.result;
  };
  reader.readAsDataURL(file);
});
$f('ceiboMapCanvas')?.addEventListener('click', event => {
  if (!ceibo.image) { setCeiboStatus('Primero cargá la imagen del mapa.',true); return; }
  const canvas=event.currentTarget, rect=canvas.getBoundingClientRect();
  ceibo.selectedPixel={u:(event.clientX-rect.left)*(canvas.width/rect.width),v:(event.clientY-rect.top)*(canvas.height/rect.height)};
  renderCeiboMap();
  setCeiboStatus(`Punto seleccionado en imagen: ${Math.round(ceibo.selectedPixel.u)}, ${Math.round(ceibo.selectedPixel.v)}. Ingresá X/Z del juego y guardalo.`);
});
$f('ceiboSavePoint')?.addEventListener('click', () => {
  const x=Number($f('ceiboWorldX')?.value), z=Number($f('ceiboWorldZ')?.value);
  if (!ceibo.selectedPixel) { setCeiboStatus('Hacé clic sobre el mapa para seleccionar el punto.',true); return; }
  if (!Number.isFinite(x)||!Number.isFinite(z)) { setCeiboStatus('Ingresá coordenadas X y Z válidas.',true); return; }
  ceibo.points.push({x,z,u:ceibo.selectedPixel.u,v:ceibo.selectedPixel.v});
  ceibo.selectedPixel=null;
  if ($f('ceiboWorldX')) $f('ceiboWorldX').value='';
  if ($f('ceiboWorldZ')) $f('ceiboWorldZ').value='';
  persistCeibo(); updateCeiboPointList(); renderCeiboMap();
  setCeiboStatus(`Punto guardado (${ceibo.points.length}). ${ceibo.points.length>=3?'Ya podés calibrar el mapa.':'Faltan puntos de referencia.'}`);
});
$f('ceiboCalibrate')?.addEventListener('click', calibrateCeibo);
$f('ceiboResetMap')?.addEventListener('click', () => {
  if (!confirm('¿Borrar la imagen y la calibración del mapa guardadas en este equipo?')) return;
  ceibo.imageData='';ceibo.image=null;ceibo.points=[];ceibo.transform=null;ceibo.selectedPixel=null;
  localStorage.removeItem(CEIBO_KEY);updateCeiboPointList();renderCeiboMap();setCeiboStatus('Mapa y calibración borrados.');
});
restoreCeibo();

// Windows desktop-only controls: hidden automatically in the browser version.
async function initDesktopControls() {
  const panel = $f('desktopControlsPanel');
  if (!panel) return;
  try {
    const response = await fetch('/desktop/settings', { cache: 'no-store' });
    if (!response.ok) return;
    const state = await response.json();
    if (!state.desktop) return;
    panel.style.display = '';
    const status = $f('desktopAppStatus');
    if (status) status.textContent = state.telemetryRunning ? 'Telemetría ejecutándose' : state.telemetryConfigured ? 'Vinculada · esperando ETS2' : 'Telemetría sin configurar';
    const startup = $f('desktopOpenAtLogin');
    if (startup) startup.checked = Boolean(state.openAtLogin);
  } catch {}
}
async function desktopAction(path, payload={}) {
  const response = await fetch(path, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || `Error HTTP ${response.status}`);
  return data;
}
$f('desktopSaveToken')?.addEventListener('click', async () => {
  const button = $f('desktopSaveToken');
  const message = $f('desktopControlsMessage');
  const driverToken = $f('desktopDriverToken')?.value.trim() || '';
  if (!driverToken) { if(message) message.textContent='Pegá primero el código de vinculación.'; return; }
  button.disabled = true;
  try {
    const result = await desktopAction('/desktop/telemetry/config', {driverToken});
    if(message) message.textContent = result.message || (result.running ? 'Conductor vinculado. La telemetría funciona en segundo plano.' : 'Código guardado; revisá el estado de telemetría.');
    if ($f('desktopDriverToken')) $f('desktopDriverToken').value='';
    await initDesktopControls();
  } catch(error) { if(message) message.textContent=error.message; }
  finally { button.disabled=false; }
});
$f('desktopInstallTelemetry')?.addEventListener('click', async () => {
  const button = $f('desktopInstallTelemetry'); const message = $f('desktopControlsMessage'); button.disabled = true;
  try {
    const result = await desktopAction('/desktop/telemetry/install');
    if (result.cancelled) { if(message) message.textContent = 'Instalación cancelada.'; return; }
    if(message) message.textContent = result.message || 'Iniciando instalación de telemetría…';
    const started = Date.now();
    let completed = false;
    while (Date.now() - started < 300000) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const response = await fetch('/desktop/telemetry/install-status', { cache:'no-store' });
      if (!response.ok) throw new Error(`No se pudo consultar el instalador (HTTP ${response.status}).`);
      const state = await response.json();
      if (state.pending && message) message.textContent = state.message || 'Instalando plugin de ETS2…';
      if (state.ok === true) { completed = true; if(message) message.textContent = (state.message || 'Telemetría instalada y verificada.') + ' Ahora cerrá y volvé a abrir ETS2.'; break; }
      if (state.ok === false) { const extra = [state.stage ? `Etapa: ${state.stage}` : '', state.details || '', state.logPath ? `Registro: ${state.logPath}` : ''].filter(Boolean).join('\n'); throw new Error([state.message || state.error || 'No se pudo instalar la telemetría.', extra].filter(Boolean).join('\n')); }
    }
    if (!completed) throw new Error('La instalación superó el tiempo de espera. Comprobá si Windows mostró el permiso de administrador y volvé a intentar.');
  } catch(error) { if(message) message.textContent = error.message; } finally { button.disabled = false; }
});
$f('desktopOpenAtLogin')?.addEventListener('change', async event => {
  const message = $f('desktopControlsMessage');
  try {
    const result = await desktopAction('/desktop/startup', {enabled:event.target.checked});
    event.target.checked=Boolean(result.openAtLogin);
    if(message) message.textContent=result.openAtLogin?'KAPIBARA se abrirá al iniciar Windows.':'Inicio automático desactivado.';
  } catch(error) { event.target.checked=!event.target.checked; if(message) message.textContent=error.message; }
});
initDesktopControls();