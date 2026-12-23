const state = {
  user: null,
  tab: 'drivers',
  driverSection: 'truckbook',
  subtab: 'mine',
  mode: 'ALL',
  search: '',
  config: { realLimit: 90, raceLimit: 100, inactiveDays: 1 },
  drivers: [],
  trips: [],
  allTrips: [],
  banned: [],
  auditLogs: [],
  staff: [],
  kpis: { totalTrips: 0, realTrips: 0, raceTrips: 0, totalKm: 0 },
  rankingSortBy: 'km',
  rankingSortDir: 'desc'
};

const TB_OVERRIDES_KEY = 'kapibara_tb_id_overrides_v1';
const DELETED_DRIVERS_KEY = 'kapibara_deleted_drivers_v1';
const DEFAULT_TB_OVERRIDES = {
  iluciano: '566595'
};

function loadTbOverrides() {
  try {
    const raw = JSON.parse(localStorage.getItem(TB_OVERRIDES_KEY) || '{}');
    return { ...DEFAULT_TB_OVERRIDES, ...raw };
  } catch {
    return { ...DEFAULT_TB_OVERRIDES };
  }
}

function saveTbOverrides(map) {
  localStorage.setItem(TB_OVERRIDES_KEY, JSON.stringify(map));
}

function loadDeletedDrivers() {
  try {
    const raw = JSON.parse(localStorage.getItem(DELETED_DRIVERS_KEY) || '[]');
    return Array.isArray(raw) ? raw.map(n => String(n).trim().toLowerCase()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function saveDeletedDrivers(list) {
  const unique = [...new Set(list.map(n => String(n).trim().toLowerCase()).filter(Boolean))];
  localStorage.setItem(DELETED_DRIVERS_KEY, JSON.stringify(unique));
}

function isDriverDeleted(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return false;
  return loadDeletedDrivers().includes(key);
}

function getActiveDrivers() {
  const deleted = new Set(loadDeletedDrivers());
  return (state.drivers || []).filter(d => !deleted.has(String(d.name || '').trim().toLowerCase()));
}

function resolveTrucksbookId(driver) {
  const overrides = loadTbOverrides();
  const key = String(driver?.name || '').trim().toLowerCase();
  return String(overrides[key] || driver?.trucksbook || '').trim();
}

function parseBulkTbOverrides(rawText) {
  const result = {};
  const lines = String(rawText || '').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(.+?)\s*[:=;,|\t]\s*([A-Za-z0-9_-]+)$/);
    if (!match) continue;
    const nameKey = match[1].trim().toLowerCase();
    const tbId = match[2].trim();
    if (nameKey && tbId) result[nameKey] = tbId;
  }
  return result;
}

const $ = (id) => document.getElementById(id);
const STAFF_ROLES = ['OWNER', 'ADMIN', 'MODERADOR'];
const isAdmin = () => Boolean(state.user && STAFF_ROLES.includes(String(state.user.role || '').toUpperCase()));
const canAccessStaffActions = () => Boolean(state.user && STAFF_ROLES.includes(String(state.user.role || '').toUpperCase()));
const isOwner = () => Boolean(state.user && String(state.user.role || '').toUpperCase() === 'OWNER');
const canClearTrips = () => canAccessStaffActions();

function parseTripTimestamp(value) {
  if (!value) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const raw = String(value).trim();
  if (!raw) return 0;

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (isoMatch) {
    const [, y, m, d, hh, mm, ss = '00'] = isoMatch;
    const date = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    const valid = date.getFullYear() === Number(y) && date.getMonth() === Number(m) - 1 && date.getDate() === Number(d);
    if (valid && !Number.isNaN(date.getTime())) return date.getTime();
  }

  // Interpret slash/dot dates as DD/MM/YYYY, matching TrucksBook exports in es-AR.
  const dayFirstMatch = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dayFirstMatch) {
    const [, d, m, y, hh = '0', mm = '0', ss = '00'] = dayFirstMatch;
    const date = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    const valid = date.getFullYear() === Number(y) && date.getMonth() === Number(m) - 1 && date.getDate() === Number(d);
    if (valid && !Number.isNaN(date.getTime())) return date.getTime();
  }

  const direct = Date.parse(raw);
  return Number.isNaN(direct) ? 0 : direct;
}

function getDriverLatestActivity(driver) {
  const key = String(driver?.name || '').trim().toLowerCase();
  const baseTs = parseTripTimestamp(driver?.lastTripAt);

  let bestTs = baseTs;
  let bestRoute = String(driver?.lastRoute || '').trim();

  const tripPool = (state.allTrips && state.allTrips.length) ? state.allTrips : (state.trips || []);
  for (const t of tripPool) {
    if (String(t?.driver || '').trim().toLowerCase() !== key) continue;
    const ts = Math.max(
      parseTripTimestamp(t?.timestamp),
      parseTripTimestamp(t?.createdAt),
      parseTripTimestamp(t?.date),
      parseTripTimestamp(t?.lastTripAt)
    );
    if (ts > bestTs) {
      bestTs = ts;
      const origin = String(t?.origin || '').trim();
      const dest = String(t?.destination || '').trim();
      const dateStr = String(t?.date || '').trim();
      if (origin || dest) {
        bestRoute = `${origin} → ${dest}${dateStr ? ` · ${dateStr}` : ''}`;
      }
    }
  }

  return {
    lastTripAtMs: bestTs,
    lastTripIso: bestTs > 0 ? new Date(bestTs).toISOString() : driver?.lastTripAt,
    lastRoute: bestRoute || '-'
  };
}

function getElapsedMs(lastTripIso) {
  const ts = typeof lastTripIso === 'number' ? lastTripIso : parseTripTimestamp(lastTripIso);
  if (!ts) return 0;
  return Math.max(0, Date.now() - ts);
}

function formatElapsed(lastTripIso) {
  const timestamp = typeof lastTripIso === 'number' ? lastTripIso : parseTripTimestamp(lastTripIso);
  if (!timestamp) return 'Sin registros';
  const diffMs = getElapsedMs(timestamp);
  const h = Math.floor(diffMs / 36e5);
  const d = Math.floor(h / 24);
  return d > 0 ? `${d} d ${h % 24} h` : `${h} h`;
}

function formatAuditDate(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'medium' });
}

function getAvgKm(driver) {
  const trips = Number(driver.trips) || 0;
  const km = Number(driver.km) || 0;
  return trips > 0 ? km / trips : 0;
}

function isRaceTrip(trip) {
  const mode = String(trip?.mode || trip?.type || trip?.category || '').trim().toUpperCase();
  if (['RACE', 'CARRERA', 'COMPETITION'].includes(mode)) return true;
  if (String(trip?.source || '').toUpperCase() === 'TELEMETRIA') return Boolean(trip?.race);
  const speed = Number(trip?.maxSpeed ?? trip?.speed ?? 0);
  const raceLimit = Number(state.config?.raceLimit) || 100;
  return Number.isFinite(speed) && speed > raceLimit;
}

function getDriverLatestRaceActivity(driver) {
  const key = String(driver?.name || '').trim().toLowerCase();
  let bestTs = 0;
  let bestRoute = '';
  let bestSpeed = null;

  const tripPool = (state.allTrips && state.allTrips.length) ? state.allTrips : (state.trips || []);
  for (const t of tripPool) {
    if (String(t?.driver || '').trim().toLowerCase() !== key) continue;
    if (!isRaceTrip(t)) continue;
    const ts = Math.max(
      parseTripTimestamp(t?.timestamp),
      parseTripTimestamp(t?.createdAt),
      parseTripTimestamp(t?.date),
      parseTripTimestamp(t?.lastTripAt)
    );
    if (ts > bestTs) {
      bestTs = ts;
      const rawSpeed = Number(t?.maxSpeed ?? t?.speed);
      bestSpeed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? Math.round(rawSpeed) : null;
      const origin = String(t?.origin || '').trim();
      const dest = String(t?.destination || '').trim();
      const dateStr = String(t?.date || '').trim();
      if (origin || dest) {
        bestRoute = `${origin} → ${dest}${dateStr ? ` · ${dateStr}` : ''}`;
      }
    }
  }

  return {
    lastTripAtMs: bestTs,
    lastTripIso: bestTs > 0 ? new Date(bestTs).toISOString() : null,
    lastRoute: bestRoute || '-',
    maxSpeed: bestSpeed
  };
}

function getIdleColumnLabel() {
  const currentMode = String(state.mode || 'ALL').toUpperCase();
  if (state.tab === 'drivers' && (currentMode === 'RACE' || currentMode === 'CARRERA')) {
    return 'ÚLTIMO VIAJE CARRERA';
  }
  return 'TIEMPO SIN RUTEAR';
}

function getDriverIdleMetrics(driver) {
  const currentMode = String(state.mode || 'ALL').toUpperCase();
  if (state.tab === 'drivers' && (currentMode === 'RACE' || currentMode === 'CARRERA')) {
    const raceActivity = getDriverLatestRaceActivity(driver);
    if (raceActivity.lastTripAtMs > 0) {
      const elapsed = formatElapsed(raceActivity.lastTripAtMs);
      const speedPart = raceActivity.maxSpeed ? ` ${raceActivity.maxSpeed} km/h` : '';
      return {
        tsMs: raceActivity.lastTripAtMs,
        elapsedMs: getElapsedMs(raceActivity.lastTripAtMs),
        text: `Carrera${speedPart} | hace ${elapsed}`,
        lastRoute: raceActivity.lastRoute,
        hasRaceTrip: true
      };
    }
    const fallback = getDriverLatestActivity(driver);
    return {
      tsMs: fallback.lastTripAtMs,
      elapsedMs: getElapsedMs(fallback.lastTripAtMs),
      text: 'Sin carrera (+101 km/h)',
      lastRoute: fallback.lastRoute,
      hasRaceTrip: false
    };
  }

  const latest = getDriverLatestActivity(driver);
  return {
    tsMs: latest.lastTripAtMs,
    elapsedMs: getElapsedMs(latest.lastTripAtMs),
    text: formatElapsed(latest.lastTripAtMs),
    lastRoute: latest.lastRoute,
    hasRaceTrip: false
  };
}

function compareRankingDrivers(a, b) {
  const dir = state.rankingSortDir === 'asc' ? 1 : -1;
  let diff = 0;

  switch (state.rankingSortBy) {
    case 'trips':
      diff = (Number(a.trips) || 0) - (Number(b.trips) || 0);
      if (diff === 0) diff = (Number(a.km) || 0) - (Number(b.km) || 0);
      break;
    case 'avgKm':
      diff = getAvgKm(a) - getAvgKm(b);
      if (diff === 0) diff = (Number(a.km) || 0) - (Number(b.km) || 0);
      break;
    case 'idle':
      diff = getDriverIdleMetrics(a).elapsedMs - getDriverIdleMetrics(b).elapsedMs;
      if (diff === 0) diff = (Number(b.km) || 0) - (Number(a.km) || 0);
      break;
    case 'km':
    default:
      diff = (Number(a.km) || 0) - (Number(b.km) || 0);
      if (diff === 0) diff = (Number(a.trips) || 0) - (Number(b.trips) || 0);
      break;
  }

  return diff * dir;
}

function renderHeaderAndAuth() {
  document.body.classList.toggle('auth-logged-out', !state.user);
  const admin = isAdmin();
  const owner = isOwner();
  const staff = canAccessStaffActions();

  $('adminActions')?.classList.toggle('hidden', !staff);
  document.querySelector('.tab[data-tab="fleet"]')?.classList.toggle('hidden', !state.user);
  $('publicNotice')?.classList.toggle('hidden', Boolean(state.user));
  $('loginCard')?.classList.toggle('hidden', Boolean(state.user));
  document.querySelectorAll('.admin-only').forEach(el => el.classList.toggle('hidden', !admin));
  ['bans', 'audit', 'backups'].forEach(sub => {
    const btn = document.querySelector(`.subtab[data-subtab="${sub}"]`);
    if (btn) btn.classList.toggle('hidden', !admin);
  });
  document.querySelector('.subtab[data-subtab="staff"]')?.classList.toggle('hidden', !staff);
  document.querySelector('.subtab[data-subtab="config"]')?.classList.toggle('hidden', !owner);

  const badge = $('roleBadge');
  if (badge) {
    if (state.user) {
      const role = String(state.user.role || '').toUpperCase();
      const label = role === 'OWNER' ? 'ADMIN / CREADOR' : role;
      badge.textContent = `${state.user.name.toUpperCase()} · ${label}`;
      badge.className = role === 'OWNER'
        ? 'badge badge-owner'
        : role === 'MODERADOR'
          ? 'badge badge-moderador'
          : 'badge badge-admin';
    } else {
      badge.textContent = 'ROL: USUARIO KAPIBARA';
      badge.className = 'badge badge-muted';
    }
  }

  const bannedTab = document.querySelector('[data-tab="banned"]');
  if (bannedTab) bannedTab.textContent = `Baneados (${state.banned.length})`;

  const showAdminWs = staff && (state.tab === 'admin' || state.tab === '__workspace__');
  $('btnAdminPanel')?.classList.toggle('active', showAdminWs);
  document.querySelector('.filters')?.classList.toggle('hidden', showAdminWs);
  $('adminWorkspace')?.classList.toggle('hidden', !showAdminWs);
  const showFleet = state.tab === 'fleet';
  const showDriverTelemetry = state.tab === 'drivers' && state.driverSection === 'telemetry';
  const showDriverSections = state.tab === 'drivers';
  $('fleetWorkspace')?.classList.toggle('hidden', !showFleet);
  $('driverSectionsNav')?.classList.toggle('hidden', !showDriverSections);
  $('driverTelemetryWorkspace')?.classList.toggle('hidden', !showDriverTelemetry);
  $('mainTableCard')?.classList.toggle('hidden', showAdminWs || showFleet || showDriverTelemetry || (state.tab === 'drivers' && state.driverSection !== 'truckbook'));
  document.querySelector('.filters')?.classList.toggle('hidden', showAdminWs || showFleet || showDriverTelemetry);
  document.querySelectorAll('[data-driver-section]').forEach(btn => {
    const active = btn.dataset.driverSection === state.driverSection;
    btn.classList.toggle('active', active);
    btn.classList.toggle('btn-info', active);
    btn.classList.toggle('btn-secondary', !active);
  });
}

function openStaffModal(user) {
  if (!canAccessStaffActions()) {
    alert('Solo Moderadores, ADMIN u OWNER pueden gestionar cuentas.');
    return;
  }

  const modal = $('staffModal');
  const form = $('staffEditForm');
  if (!modal || !form || !user) return;

  form.dataset.currentUsername = user.username ?? '';
  form.id.value = user.id ?? '';
  form.username.value = user.username ?? '';
  form.name.value = user.name ?? '';
  form.role.value = user.role ?? 'USUARIO';
  form.active.checked = user.active !== false;
  form.resetPassword.value = '';
  modal.showModal();
}

$('cancelStaffEdit')?.addEventListener('click', () => {
  $('staffModal')?.close();
});

$('staffEditForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!canAccessStaffActions()) {
    alert('Solo Moderadores, ADMIN u OWNER pueden gestionar cuentas.');
    return;
  }

  const form = e.currentTarget;
  const payload = {
    id: form.id.value || undefined,
    currentUsername: form.dataset.currentUsername || form.username.value.trim(),
    username: form.username.value.trim(),
    name: form.name.value.trim(),
    role: form.role.value,
    active: form.active.checked,
    resetPassword: form.resetPassword.value || undefined
  };

  const res = await fetch('/api/admin/users', {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    alert(data.error || 'No se pudo actualizar el usuario');
    return;
  }

  $('staffModal')?.close();
  await refreshAll();
});

$('cancelCreateStaff')?.addEventListener('click', () => {
  $('createStaffModal')?.close();
});

$('createStaffForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!isOwner()) {
    alert('Solo el rol OWNER puede crear cuentas.');
    return;
  }

  const form = e.currentTarget;
  const msgEl = $('createStaffMsg');
  // Use elements.namedItem: form.name is a built-in HTMLFormElement
  // property and can mask the input whose name is also "name".
  const usernameInput = form.elements.namedItem('username');
  const nameInput = form.elements.namedItem('name');
  const roleInput = form.elements.namedItem('role');
  const passwordInput = form.elements.namedItem('password');

  const payload = {
    username: String(usernameInput?.value || '').trim().toLowerCase(),
    name: String(nameInput?.value || '').trim(),
    role: String(roleInput?.value || 'USUARIO').toUpperCase(),
    password: String(passwordInput?.value || '')
  };

  if (payload.password.length < 4) {
    if (msgEl) msgEl.textContent = 'La contraseña debe tener al menos 4 caracteres.';
    return;
  }

  if (msgEl) msgEl.textContent = '';

  let res = await fetch('/api/users', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (res.status === 404 || res.status === 405) {
    res = await fetch('/api/admin/users', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (msgEl) msgEl.textContent = data.error || 'No se pudo crear la cuenta.';
    return;
  }

  form.reset();
  $('createStaffModal')?.close();
  await refreshAll();
});

function renderKPIs() {
  $('kpiTotalTrips').textContent = state.kpis.totalTrips;
  $('kpiRealTrips').textContent = state.kpis.realTrips;
  $('kpiRaceTrips').textContent = state.kpis.raceTrips;
  $('kpiKm').textContent = `${Number(state.kpis.totalKm).toLocaleString('es-AR')} Km`;
}

function renderMainTable() {
  const q = state.search.toLowerCase();
  const thead = document.querySelector('thead tr');
  const tbody = $('tableBody');
  if (!thead || !tbody) return;

  document.getElementById('rankingBar')?.remove();

  const deletedSet = new Set(loadDeletedDrivers());
  const activeDrivers = getActiveDrivers();
  const activeTrips = (state.trips || []).filter(t => !deletedSet.has(String(t.driver || '').trim().toLowerCase()));

  if (state.tab === 'trips') {
    thead.innerHTML = '<th>CONDUCTOR</th><th>ORIGEN</th><th>DESTINO</th><th>KM</th><th>VEL. MÁX</th><th>FECHA</th>';
    const rows = activeTrips.filter(t => `${t.driver} ${t.origin} ${t.destination}`.toLowerCase().includes(q));
    tbody.innerHTML = rows.map(t => `
      <tr>
        <td><strong>${t.driver}</strong></td>
        <td>${t.origin}</td>
        <td>${t.destination}</td>
        <td class="cyan">${t.km} km</td>
        <td class="${t.maxSpeed > state.config.raceLimit ? 'amber' : 'green'}">${t.maxSpeed} km/h</td>
        <td>${t.date}</td>
      </tr>
    `).join('');
    return;
  }

  if (state.tab === 'ranking') {
    const thStyle = (key) => {
      const active = state.rankingSortBy === key;
      return `style="cursor:pointer;user-select:none;color:${active ? '#00b7ff' : 'inherit'}"`;
    };
    const arrow = (key) =>
      state.rankingSortBy === key ? (state.rankingSortDir === 'desc' ? ' ↓' : ' ↑') : '';

    thead.innerHTML = `
      <th>PUESTO</th>
      <th>CONDUCTOR</th>
      <th>ESTADO</th>
      <th data-sort="trips" ${thStyle('trips')}>VIAJES${arrow('trips')}</th>
      <th data-sort="km" ${thStyle('km')}>KM TOTAL${arrow('km')}</th>
      <th data-sort="avgKm" ${thStyle('avgKm')}>PROM. KM/VIAJE${arrow('avgKm')}</th>
      <th>ÚLTIMA RUTA</th>
      <th data-sort="idle" ${thStyle('idle')}>TIEMPO SIN RUTEAR${arrow('idle')}</th>
    `;

    let ranked = [...activeDrivers].sort(compareRankingDrivers);
    if (q) ranked = ranked.filter(d => `${d.name} ${d.lastRoute}`.toLowerCase().includes(q));

    tbody.innerHTML = ranked.map((d, idx) => {
      const pos = idx + 1;
      const medal = pos === 1 ? '🥇 ' : pos === 2 ? '🥈 ' : pos === 3 ? '🥉 ' : '';
      const latest = getDriverLatestActivity(d);
      const elapsedMs = getElapsedMs(latest.lastTripAtMs);
      const elapsed = formatElapsed(latest.lastTripAtMs);
      const inactive = latest.lastTripAtMs > 0 && elapsedMs > state.config.inactiveDays * 864e5;
      const avgKm = Math.round(getAvgKm(d)).toLocaleString('es-AR');
      const isBanned = Boolean(d.banned) || bannedNames.has(String(d.name || '').trim().toLowerCase());
      if (isBanned) {
        return `
          <tr>
            <td><strong class="muted">#${pos}</strong></td>
            <td><strong>${d.name}</strong></td>
            <td><span class="pill pill-banned">Baneado</span></td>
            <td class="muted">-</td>
            <td class="muted">-</td>
            <td class="muted">-</td>
            <td class="muted">-</td>
            <td class="muted">-</td>
          </tr>
        `;
      }

      return `
        <tr>
          <td><strong class="${pos <= 3 ? 'amber' : ''}">${medal}#${pos}</strong></td>
          <td><strong>${d.name}</strong></td>
          <td><span class="pill ${inactive ? 'pill-inactive' : 'pill-active'}">${inactive ? 'Inactivo' : 'Activo'}</span></td>
          <td>${d.trips}</td>
          <td class="cyan"><strong>${Number(d.km).toLocaleString('es-AR')} km</strong></td>
          <td>${avgKm} km</td>
          <td>${latest.lastRoute}</td>
          <td class="${elapsed.includes('d') ? 'amber' : 'green'}">${elapsed}</td>
        </tr>
      `;
    }).join('');

    thead.querySelectorAll('th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (state.rankingSortBy === key) {
          state.rankingSortDir = state.rankingSortDir === 'desc' ? 'asc' : 'desc';
        } else {
          state.rankingSortBy = key;
          state.rankingSortDir = 'desc';
        }
        renderMainTable();
      });
    });

    return;
  }

  thead.innerHTML = `<th>CONDUCTOR</th><th>ESTADO</th><th>PERFIL TRUCKSBOOK</th><th>VIAJES</th><th>KM TOTAL</th><th>ÚLTIMA RUTA</th><th>${getIdleColumnLabel()}</th>`;
  let list = state.tab === 'banned' ? state.banned : activeDrivers;
  if (q) list = list.filter(d => `${d.name} ${d.lastRoute}`.toLowerCase().includes(q));

  const currentMode = String(state.mode || 'ALL').toUpperCase();
  const isRaceDriversView = state.tab === 'drivers' && (currentMode === 'RACE' || currentMode === 'CARRERA');
  const bannedNames = new Set((state.banned || []).map(b => String(b?.name || b || '').trim().toLowerCase()));

  tbody.innerHTML = list.map(d => {
    const latest = getDriverLatestActivity(d);
    const idle = getDriverIdleMetrics(d);
    const inactive = latest.lastTripAtMs > 0 && getElapsedMs(latest.lastTripAtMs) > state.config.inactiveDays * 864e5;
    const isBanned = state.tab === 'banned' || Boolean(d.banned) || bannedNames.has(String(d.name || '').trim().toLowerCase());
    const statusClass = isBanned ? 'pill-banned' : (inactive ? 'pill-inactive' : 'pill-active');
    const statusLabel = isBanned ? 'Baneado' : (inactive ? 'Inactivo' : 'Activo');
    const tbId = resolveTrucksbookId(d);
    const idleClass = isRaceDriversView
      ? (idle.hasRaceTrip ? 'amber' : 'muted')
      : (idle.text.includes('d') ? 'amber' : '');
    if (isBanned) {
      return `
        <tr>
          <td><strong>${d.name}</strong></td>
          <td><span class="pill pill-banned">Baneado</span></td>
          <td class="muted">-</td>
          <td class="muted">-</td>
          <td class="muted">-</td>
          <td class="muted">-</td>
          <td class="muted">-</td>
        </tr>
      `;
    } `
      <tr>
        <td><strong>${d.name}</strong></td>
        <td><span class="pill ${statusClass}">${statusLabel}</span></td>
        <td><a class="cyan" href="https://trucksbook.eu/profile/${encodeURIComponent(tbId)}" target="_blank" rel="noreferrer">${tbId || '-'} ↗</a></td>
        <td>${d.trips}</td>
        <td class="cyan">${Number(d.km).toLocaleString('es-AR')} km</td>
        <td>${latest.lastRoute}</td>
        <td class="${idleClass}">${idle.text}</td>
      </tr>
    `;
  }).join('');
}

async function loadStaff() {
  if (!canAccessStaffActions()) {
    state.staff = [];
    return;
  }
  const res = await fetch('/api/users', { credentials: 'include' });
  if (res.ok) {
    const data = await res.json();
    state.staff = data.users || [];
  }
}

function renderAdminSubtab() {
  if (!canAccessStaffActions()) return;
  const box = $('adminSubcontent');
  if (!box) return;

  const admin = isAdmin();
  const owner = isOwner();

  if (state.subtab === 'drivers-ids') {
    const overrides = loadTbOverrides();
    const deletedList = loadDeletedDrivers();
    const activeDrivers = getActiveDrivers();
    const bulkSeed = activeDrivers
      .map(d => `${d.name}:${resolveTrucksbookId(d)}`)
      .join('\n');

    const restoredSection = deletedList.length
      ? `
        <div class="auth-row" style="margin-top:14px;flex-wrap:wrap;gap:8px;align-items:center;">
          <span class="muted">Eliminados de la base (${deletedList.length}):</span>
          ${deletedList.map(nameKey => `
            <button class="btn btn-secondary" type="button" data-restore-driver="${nameKey}">Restaurar ${nameKey}</button>
          `).join('')}
        </div>
      `
      : '';

    box.innerHTML = `
      <div class="bulk-tb-box" style="margin-bottom:14px;display:grid;gap:8px;">
        <label style="font-size:0.88rem;color:var(--muted);">
          Carga masiva (uno por línea: <code>Conductor:ID</code>, <code>Conductor=ID</code> o <code>Conductor,ID</code>)
        </label>
        <textarea
          id="bulkTbIdsInput"
          rows="6"
          style="width:100%;background:#070e1a;color:var(--text);border:1px solid var(--border);border-radius:8px;padding:10px;font-family:monospace;"
        >${bulkSeed}</textarea>
        <div class="auth-row">
          <button class="btn btn-success" type="button" data-apply-bulk-tb>Aplicar todos</button>
          <button class="btn btn-secondary" type="button" data-reset-all-tb>Restaurar todos</button>
        </div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Conductor</th>
            <th>ID original</th>
            <th>ID TrucksBook</th>
            <th>Perfil</th>
            <th>Acción</th>
          </tr>
        </thead>
        <tbody>
          ${activeDrivers.map(d => {
            const key = String(d.name || '').trim().toLowerCase();
            const currentId = resolveTrucksbookId(d);
            return `
              <tr data-driver-row="${d.name}">
                <td><strong>${d.name}</strong></td>
                <td><code>${d.trucksbook || '-'}</code></td>
                <td>
                  <input
                    type="text"
                    class="tb-id-input"
                    data-driver-name="${d.name}"
                    value="${currentId}"
                    placeholder="Ej. 566595"
                  />
                </td>
                <td>
                  <a class="cyan" href="https://trucksbook.eu/profile/${encodeURIComponent(currentId)}" target="_blank" rel="noreferrer">Abrir ↗</a>
                </td>
                <td>
                  <button class="btn btn-success" type="button" data-save-tb-id="${d.name}">Guardar ID</button>
                  ${overrides[key] ? `<button class="btn btn-secondary" type="button" data-reset-tb-id="${d.name}">Restaurar</button>` : ''}
                  <button class="btn btn-danger" type="button" data-delete-driver="${d.name}">Eliminar</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
      ${restoredSection}
    `;
    return;
  }

  if (!admin) {
    state.subtab = 'drivers-ids';
    renderAdminSubtab();
    return;
  }

  if (state.subtab === 'staff') {
    box.innerHTML = `
      <div class="auth-row" style="justify-content:flex-end;margin-bottom:12px;">
        ${owner ? '<button id="btnOpenCreateStaff" type="button" class="btn btn-success">+ Agregar cuenta</button>' : ''}
      </div>
      <table>
        <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Estado</th><th>Acción</th></tr></thead>
        <tbody>
          ${state.staff.map(u => `
            <tr>
              <td><code>${u.username}</code></td>
              <td>${u.name}</td>
              <td class="amber">${u.role}</td>
              <td class="${u.active !== false ? 'green' : 'pill-inactive'}">${u.registrationPending ? 'Pendiente de aprobación' : (u.active !== false ? 'Activo' : 'Inactivo')}</td>
              <td>
                <button class="btn btn-amber" type="button" data-edit-staff="${u.id ?? u.username}">Editar</button>
                <button class="btn btn-secondary" type="button" data-toggle-user="${u.username}" data-active="${u.active === false}">${u.active !== false ? 'Desactivar' : 'Activar'}</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
    return;
  }

  if (state.subtab === 'config') {
    if (!owner) {
      state.subtab = 'drivers-ids';
      renderAdminSubtab();
      return;
    }
    box.innerHTML = `
      <form id="configForm" class="auth-row">
        <label>Límite Real: <input name="realLimit" type="number" value="${state.config.realLimit}" /></label>
        <label>Límite Carrera: <input name="raceLimit" type="number" value="${state.config.raceLimit}" /></label>
        <label>Días inactividad: <input name="inactiveDays" type="number" value="${state.config.inactiveDays}" /></label>
        <button class="btn btn-success" type="submit">Guardar configuración</button>
      </form>
    `;
    $('configForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.currentTarget));
      const res = await fetch('/api/admin/action', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SAVE_CONFIG', payload })
      });
      if (res.ok) await refreshAll();
    });
    return;
  }

  if (state.subtab === 'bans') {
    const activeDrivers = getActiveDrivers();
    box.innerHTML = activeDrivers.map(d => `
      <div class="auth-row" style="margin-bottom:8px">
        <span><strong>${d.name}</strong> (${d.banned ? 'Baneado' : 'Limpio'})</span>
        <button class="btn btn-danger" type="button" data-ban-driver="${d.name}">${d.banned ? 'Quitar ban' : 'Banear'}</button>
      </div>
    `).join('');
    return;
  }

  if (state.subtab === 'audit') {
    box.innerHTML = `<ul>${state.auditLogs.map(l => `
      <li><code>${formatAuditDate(l.at)}</code> · <strong>${l.actor}</strong> · ${l.action}${l.detail ? ` · <span class="muted">${l.detail}</span>` : ''}</li>
    `).join('')}</ul>`;
    return;
  }

  if (state.subtab === 'backups') {
    const clearBtnHtml = canClearTrips()
      ? '<button id="btnClearTrips" type="button" class="btn btn-danger">Limpiar viajes</button>'
      : '';
    box.innerHTML = `
      <div class="auth-row">
        <button id="btnBackup" type="button" class="btn btn-info">Descargar Backup JSON</button>
        ${clearBtnHtml}
      </div>
    `;
    $('btnBackup')?.addEventListener('click', async () => {
      const res = await fetch('/api/admin/action', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BACKUP_JSON' })
      });
      if (!res.ok) return;
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data.backup, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'kapibara-backup.json';
      a.click();
    });
    $('btnClearTrips')?.addEventListener('click', async () => {
      if (!confirm('¿Borrar todos los viajes para cargar un nuevo CSV?')) return;
      const res = await fetch('/api/admin/action', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CLEAR_TRIPS' })
      });
      const data = await res.json().catch(() => ({}));
      alert(res.ok ? 'Historial limpio.' : (data.error || 'Sin permisos'));
      if (res.ok) await refreshAll();
    });
    return;
  }

  const activeDrivers = getActiveDrivers();
  const overrides = loadTbOverrides();
  const deletedDrivers = loadDeletedDrivers();
  const bannedCount = activeDrivers.filter(d => d.banned).length;
  const overridesCount = Object.keys(overrides).length;
  const roleUpper = String(state.user.role || '').toUpperCase();
  const roleLabel = roleUpper === 'OWNER' ? 'ADMIN / CREADOR' : state.user.role;

  const bansRowsHtml = activeDrivers.length
    ? activeDrivers.map(d => `
      <div class="auth-row" style="margin-bottom:8px;justify-content:space-between;align-items:center;padding:8px 10px;background:#070e1a;border:1px solid var(--border);border-radius:8px;">
        <span><strong>${d.name}</strong> <span class="muted">(${d.banned ? 'Baneado' : 'Limpio'})</span></span>
        <button class="btn btn-danger" type="button" data-ban-driver="${d.name}">${d.banned ? 'Quitar ban' : 'Banear'}</button>
      </div>
    `).join('')
    : '<p class="muted">No hay conductores activos.</p>';

  const auditRowsHtml = state.auditLogs.length
    ? `<ul style="margin:0;padding-left:18px;display:grid;gap:6px;max-height:260px;overflow:auto;">${state.auditLogs.map(l => `
      <li><code>${formatAuditDate(l.at)}</code> · <strong>${l.actor}</strong> · ${l.action}${l.detail ? ` · <span class="muted">${l.detail}</span>` : ''}</li>
    `).join('')}</ul>`
    : '<p class="muted">Sin registros de auditoría todavía.</p>';

  const quickStaffBtn = owner
    ? `<button class="btn btn-secondary" type="button" data-open-subtab="staff">Roles</button>`
    : '';
  const quickConfigBtn = owner
    ? `<button class="btn btn-secondary" type="button" data-open-subtab="config">Configuración VTC</button>`
    : '';
  const clearBtnHtml = canClearTrips()
    ? '<button id="btnClearTrips" type="button" class="btn btn-danger">Limpiar viajes</button>'
    : '';

  box.innerHTML = `
    <div style="display:grid;gap:14px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:12px 14px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
        <div>
          <div style="font-size:1rem;">Sesión activa: <strong>${state.user.name}</strong> <span class="amber">(${roleLabel})</span></div>
          <div class="muted" style="font-size:0.85rem;">Centro de control unificado de Transporte Kapibara.</div>
        </div>
        <div class="auth-row" style="gap:8px;">
          <button class="btn btn-secondary" type="button" data-open-subtab="drivers-ids">Conductores e IDs</button>
          ${quickStaffBtn}
          ${quickConfigBtn}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">
        <div style="padding:12px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
          <div class="muted" style="font-size:0.78rem;text-transform:uppercase;">Conductores activos</div>
          <div class="cyan" style="font-size:1.35rem;font-weight:700;">${activeDrivers.length}</div>
        </div>
        <div style="padding:12px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
          <div class="muted" style="font-size:0.78rem;text-transform:uppercase;">Baneados</div>
          <div class="amber" style="font-size:1.35rem;font-weight:700;">${bannedCount}</div>
        </div>
        <div style="padding:12px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
          <div class="muted" style="font-size:0.78rem;text-transform:uppercase;">IDs editados / Eliminados</div>
          <div style="font-size:1.35rem;font-weight:700;">${overridesCount} / ${deletedDrivers.length}</div>
        </div>
        <div style="padding:12px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
          <div class="muted" style="font-size:0.78rem;text-transform:uppercase;">Eventos auditoría</div>
          <div class="green" style="font-size:1.35rem;font-weight:700;">${state.auditLogs.length}</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;">
        <section style="padding:14px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
          <h3 style="margin:0 0 10px;font-size:0.98rem;">Sanciones / Baneos</h3>
          ${bansRowsHtml}
        </section>

        <section style="padding:14px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
          <h3 style="margin:0 0 10px;font-size:0.98rem;">Backups y Limpieza</h3>
          <div class="auth-row" style="flex-wrap:wrap;gap:8px;">
            <button id="btnBackup" type="button" class="btn btn-info">Descargar Backup JSON</button>
            ${clearBtnHtml}
          </div>
          <p class="muted" style="margin:10px 0 0;font-size:0.83rem;">Exportá un respaldo completo en JSON o limpiá el historial de viajes.</p>
        </section>
      </div>

      <section style="padding:14px;background:#070e1a;border:1px solid var(--border);border-radius:10px;">
        <h3 style="margin:0 0 10px;font-size:0.98rem;">Auditoría</h3>
        ${auditRowsHtml}
      </section>
    </div>
  `;

  $('btnBackup')?.addEventListener('click', async () => {
    const res = await fetch('/api/admin/action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'BACKUP_JSON' })
    });
    if (!res.ok) return;
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data.backup, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'kapibara-backup.json';
    a.click();
  });

  $('btnClearTrips')?.addEventListener('click', async () => {
    if (!confirm('¿Borrar todos los viajes para cargar un nuevo CSV?')) return;
    const res = await fetch('/api/admin/action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CLEAR_TRIPS' })
    });
    const data = await res.json().catch(() => ({}));
    alert(res.ok ? 'Historial limpio.' : (data.error || 'Sin permisos'));
    if (res.ok) await refreshAll();
  });
}

async function refreshAll() {
  const me = await (await fetch('/api/auth/me', { credentials: 'include' })).json();
  state.user = me.authenticated ? me.user : null;
  const staff = canAccessStaffActions();

  const tripsRes = await fetch(`/api/trips?mode=${encodeURIComponent(state.mode)}`);
  if (tripsRes.ok) {
    const data = await tripsRes.json();
    state.config = data.config || state.config;
    state.kpis = data.kpis;
    state.drivers = data.drivers || [];
    state.trips = data.trips || [];
    state.banned = data.banned || [];
    state.auditLogs = data.auditLogs || [];
    if (String(state.mode || 'ALL').toUpperCase() === 'ALL') {
      state.allTrips = data.trips || [];
    } else if (!state.allTrips.length) {
      fetch('/api/trips?mode=ALL')
        .then(r => (r.ok ? r.json() : null))
        .then(allData => {
          if (allData?.trips) {
            state.allTrips = allData.trips;
            renderMainTable();
          }
        })
        .catch(() => null);
    }
  }

  if (isOwner()) {
    await loadStaff();
  } else {
    state.staff = [];
  }

  renderHeaderAndAuth();
  renderKPIs();
  renderMainTable();
  if (staff) {
    renderAdminSubtab();
  }
}

$('loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.currentTarget));
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  $('authMsg').textContent = res.ok ? 'Sesión iniciada.' : (data.error || 'Error al entrar');
  if (res.ok) await refreshAll();
});

$('registerForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const body = Object.fromEntries(new FormData(form));
  if (body.password !== body.confirmPassword) {
    $('authMsg').textContent = 'Las contraseñas no coinciden.';
    return;
  }
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: body.name, username: body.username, password: body.password })
  });
  const data = await res.json().catch(() => ({}));
  $('authMsg').textContent = res.ok
    ? 'Registro enviado como USUARIO. Un Moderador, ADMIN u OWNER debe aprobar y activar tu cuenta antes de iniciar sesión.'
    : (data.error || 'No se pudo crear la cuenta.');
  if (res.ok) form.reset();
});

$('btnToggleRegister')?.addEventListener('click', () => {
  const form = $('registerForm');
  const opening = form.classList.contains('hidden');
  $('loginForm').classList.toggle('hidden', opening);
  $('changePassForm').classList.add('hidden');
  form.classList.toggle('hidden', !opening);
  $('btnToggleChangePass').textContent = '🔑 Cambiar contraseña';
  $('btnToggleRegister').textContent = opening ? 'Volver al inicio de sesión' : '＋ Registrarse';
  $('authMsg').textContent = '';
});

$('changePassForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.currentTarget));
  if (fd.newPassword !== fd.confirmPassword) {
    $('authMsg').textContent = 'Las contraseñas no coinciden.';
    return;
  }
  const res = await fetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fd)
  });
  const data = await res.json().catch(() => ({}));
  $('authMsg').textContent = res.ok ? 'Clave actualizada. Ya podés entrar.' : (data.error || 'Error');
  if (res.ok) {
    e.currentTarget.classList.add('hidden');
    $('loginForm').classList.remove('hidden');
  }
});

$('btnToggleChangePass')?.addEventListener('click', () => {
  const cp = $('changePassForm');
  const isHidden = cp.classList.toggle('hidden');
  $('registerForm')?.classList.add('hidden');
  $('btnToggleRegister').textContent = '＋ Registrarse';
  $('loginForm').classList.toggle('hidden', !isHidden);
  $('btnToggleChangePass').textContent = isHidden ? '🔑 Cambiar contraseña' : 'Volver al login';
});

$('btnLogout')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
  state.user = null;
  state.staff = [];
  state.tab = 'drivers';
  renderHeaderAndAuth();
  renderMainTable();
});

$('btnAdminPanel')?.addEventListener('click', () => {
  state.tab = 'admin';
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  renderHeaderAndAuth();
  renderAdminSubtab();
});

$('btnExportCsv')?.addEventListener('click', () => {
  window.location.href = '/api/trips/export';
});

$('csvInput')?.addEventListener('change', async (e) => {
  const input = e.currentTarget;
  const file = input.files?.[0];
  if (!file) return;

  const statusEl = $('authMsg');
  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  try {
    setStatus(`Leyendo ${file.name}...`);
    const csvText = await file.text();
    if (!csvText.trim()) {
      setStatus('El archivo CSV está vacío.');
      alert('El archivo CSV está vacío.');
      return;
    }

    setStatus(`Importando ${file.name}...`);
    const deletedDrivers = loadDeletedDrivers();
    const res = await fetch('/api/trips/import', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ csvText, filename: file.name, deletedDrivers })
    });

    const rawText = await res.text();
    let data = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = { error: rawText || `Error HTTP ${res.status}` };
    }

    if (!res.ok) {
      const msg = data.error || `Error al importar (HTTP ${res.status})`;
      setStatus(msg);
      alert(msg);
      return;
    }

    if (deletedDrivers.length) {
      await fetch('/api/admin/action', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DELETE_DRIVERS_BULK',
          payload: { drivers: deletedDrivers }
        })
      }).catch(() => null);
    }

    const count = data.rowsParsed ?? data.imported ?? 0;
    const msg = `Importados ${count} registros desde ${file.name}.`;
    setStatus(msg);
    alert(msg);
    await refreshAll();
  } catch (err) {
    const msg = `Fallo de red/lectura al importar CSV: ${err?.message || err}`;
    setStatus(msg);
    alert(msg);
  } finally {
    input.value = '';
  }
});

document.querySelectorAll('[data-driver-section]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.driverSection = btn.dataset.driverSection === 'telemetry' ? 'telemetry' : 'truckbook';
    renderHeaderAndAuth();
  });
});

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    state.tab = btn.dataset.tab;
    renderHeaderAndAuth();
    renderMainTable();
    renderAdminSubtab();
  });
});

document.querySelectorAll('.subtab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.subtab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    state.subtab = btn.dataset.subtab;
    renderAdminSubtab();
  });
});

document.querySelectorAll('.chip').forEach(btn => {
  btn.addEventListener('click', async () => {
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    state.mode = btn.dataset.mode;
    await refreshAll();
  });
});

$('searchInput')?.addEventListener('input', (e) => {
  state.search = e.target.value;
  renderMainTable();
});

document.addEventListener('click', async (e) => {
  if (e.target.closest('#btnOpenCreateStaff')) {
    if (!isOwner()) {
      alert('Solo el rol OWNER puede crear cuentas.');
      return;
    }
    $('createStaffForm')?.reset();
    if ($('createStaffMsg')) $('createStaffMsg').textContent = '';
    $('createStaffModal')?.showModal();
    return;
  }

  const target = e.target.closest('[data-open-subtab], [data-ban-driver], [data-toggle-user], [data-edit-staff], [data-save-tb-id], [data-reset-tb-id], [data-apply-bulk-tb], [data-reset-all-tb], [data-delete-driver], [data-restore-driver]');
  if (!target) return;

  if (target.dataset.deleteDriver) {
    const driverName = target.dataset.deleteDriver;
    if (!confirm(`¿Eliminar a "${driverName}" de la base y volver a aplicarlo cada vez que importes o actualices un CSV?`)) return;

    const deleted = loadDeletedDrivers();
    deleted.push(driverName);
    saveDeletedDrivers(deleted);

    await fetch('/api/admin/action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'DELETE_DRIVER',
        payload: { driver: driverName, persistAcrossCsv: true }
      })
    }).catch(() => null);

    renderMainTable();
    renderAdminSubtab();
    return;
  }

  if (target.dataset.restoreDriver) {
    const nameKey = String(target.dataset.restoreDriver || '').trim().toLowerCase();
    const deleted = loadDeletedDrivers().filter(n => n !== nameKey);
    saveDeletedDrivers(deleted);

    await fetch('/api/admin/action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'RESTORE_DRIVER',
        payload: { driver: nameKey }
      })
    }).catch(() => null);

    renderMainTable();
    renderAdminSubtab();
    return;
  }

  if (target.dataset.applyBulkTb !== undefined) {
    const raw = $('bulkTbIdsInput')?.value || '';
    const parsed = parseBulkTbOverrides(raw);
    const entries = Object.entries(parsed);
    if (!entries.length) {
      alert('No se detectaron líneas válidas. Usá formato Conductor:ID.');
      return;
    }

    const overrides = { ...loadTbOverrides(), ...parsed };
    saveTbOverrides(overrides);

    await fetch('/api/admin/action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'SET_DRIVER_TRUCKSBOOK_IDS_BULK',
        payload: { overrides }
      })
    }).catch(() => null);

    renderMainTable();
    renderAdminSubtab();
    alert(`Se actualizaron ${entries.length} IDs de TrucksBook.`);
    return;
  }

  if (target.dataset.resetAllTb !== undefined) {
    saveTbOverrides({});
    renderMainTable();
    renderAdminSubtab();
    return;
  }

  if (target.dataset.saveTbId) {
    const driverName = target.dataset.saveTbId;
    const row = target.closest('tr');
    const input = row?.querySelector('.tb-id-input');
    const nextId = String(input?.value || '').trim();
    if (!nextId) {
      alert('Ingresá un ID de TrucksBook válido.');
      return;
    }

    const overrides = loadTbOverrides();
    overrides[driverName.toLowerCase()] = nextId;
    saveTbOverrides(overrides);

    await fetch('/api/admin/action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'SET_DRIVER_TRUCKSBOOK_ID',
        payload: { driver: driverName, trucksbook: nextId }
      })
    }).catch(() => null);

    renderMainTable();
    renderAdminSubtab();
    return;
  }

  if (target.dataset.resetTbId) {
    const driverName = target.dataset.resetTbId;
    const overrides = loadTbOverrides();
    delete overrides[driverName.toLowerCase()];
    saveTbOverrides(overrides);
    renderMainTable();
    renderAdminSubtab();
    return;
  }

  if (target.dataset.openSubtab) {
    const nextSub = target.dataset.openSubtab;
    state.subtab = nextSub;
    document.querySelectorAll('.subtab').forEach(t => t.classList.toggle('active', t.dataset.subtab === nextSub));
    renderAdminSubtab();
    return;
  }

  if (target.dataset.banDriver) {
    await fetch('/api/admin/action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'TOGGLE_BAN', payload: { driver: target.dataset.banDriver } })
    });
    await refreshAll();
    return;
  }

  if (target.dataset.toggleUser) {
    if (!canAccessStaffActions()) {
      alert('Solo Moderadores, ADMIN u OWNER pueden aprobar cuentas.');
      return;
    }
    await fetch('/api/users', {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: target.dataset.toggleUser, active: target.dataset.active === 'true' })
    });
    await refreshAll();
    return;
  }

  if (target.dataset.editStaff) {
    if (!canAccessStaffActions()) {
      alert('Solo Moderadores, ADMIN u OWNER pueden gestionar cuentas.');
      return;
    }
    const key = target.dataset.editStaff;
    const user = state.staff.find(u => String(u.id) === key || u.username === key);
    if (user) openStaffModal(user);
  }
});

refreshAll();
// Mantiene las instalaciones abiertas sincronizadas con los cambios de otros usuarios.
let kapibaraRefreshBusy = false;
setInterval(async () => {
  if (document.hidden || kapibaraRefreshBusy) return;
  kapibaraRefreshBusy = true;
  try { await refreshAll(); } catch (error) { console.warn('[KAPIBARA] No se pudo actualizar la vista:', error); }
  finally { kapibaraRefreshBusy = false; }
}, 15000);