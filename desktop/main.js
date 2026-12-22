import { app, BrowserWindow, dialog, Tray, Menu, nativeImage } from 'electron';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
if (process.platform === 'win32') {
  app.setPath('userData', path.join(app.getPath('appData'), 'KAPIBARA Ceibo Live'));
}
let server;
let mainWindow;
let tray;
let isQuitting = false;
let liveAgentProcess;
let liveAgentLog;
let liveAgentRestartTimer;
let liveAgentStopping = false;


const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8'
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 12 * 1024 * 1024) {
        reject(new Error('El archivo enviado supera el límite de 12 MB.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8');
      const type = String(req.headers['content-type'] || '');
      if (type.includes('application/json')) {
        try { resolve(JSON.parse(raw || '{}')); }
        catch { reject(new Error('JSON inválido.')); }
      } else resolve(raw);
    });
    req.on('error', reject);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const pathname = decodeURIComponent(url.pathname);
  // Local-only controls available to the installed Windows desktop app.
  if (pathname.startsWith('/desktop/')) {
    if (req.method === 'GET' && pathname === '/desktop/update-check') {
      const currentVersion = app.getVersion();
      try {
        const response = await fetch('https://api.github.com/repos/transportekapibara-lab/KAPIBARA-WINDOWS/releases/latest', {
          headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'KAPIBARA-Desktop-Updater' }
        });
        if (!response.ok) throw new Error(`GitHub respondió ${response.status}`);
        const release = await response.json();
        const latestVersion = String(release.tag_name || release.name || '').replace(/^v/i, '').trim();
        const parts = value => String(value).split('.').map(part => Number.parseInt(part, 10) || 0);
        const a = parts(currentVersion), b = parts(latestVersion);
        let comparison = 0;
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
          if ((b[i] || 0) > (a[i] || 0)) { comparison = 1; break; }
          if ((b[i] || 0) < (a[i] || 0)) { comparison = -1; break; }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, currentVersion, latestVersion, upToDate: comparison <= 0,
          releaseUrl: release.html_url || 'https://github.com/transportekapibara-lab/KAPIBARA-WINDOWS/releases' }));
      } catch {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, currentVersion, error: 'No se pudo consultar GitHub. Revisá tu conexión e intentá nuevamente.' }));
      }
      return;
    }
    if (req.method === 'GET' && pathname === '/desktop/settings') {
      const agentDir = path.join(app.getPath('userData'), 'live-agent');
      const configPath = path.join(agentDir, 'config.json');
      let configured = false;
      try { const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')); configured = Boolean(String(cfg.driverToken || '').trim() && !String(cfg.driverToken).startsWith('PEGAR_AQUI')); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ desktop: true, telemetryConfigured: configured, telemetryRunning: Boolean(liveAgentProcess), openAtLogin: app.getLoginItemSettings().openAtLogin }));
      return;
    }
    if (req.method === 'POST' && pathname === '/desktop/telemetry/config') {
      try {
        const body = await readBody(req);
        let token = String(body?.driverToken || '').trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, '');
        if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw new Error('El código no tiene el formato esperado. Copiá el código completo que genera KAPIBARA para ese conductor.');
        const agentDir = path.join(app.getPath('userData'), 'live-agent');
        fs.mkdirSync(agentDir, { recursive: true });
        const configPath = path.join(agentDir, 'config.json');
        let current = {};
        try { current = JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch {}
        const remoteBase = (process.env.KAPIBARA_API_URL || 'https://kapibara-windows.vercel.app').replace(/\/$/, '');
        current.driverToken = token;
        current.kapibaraApiUrl = `${remoteBase}/api/fleet/live`;
        current.sendEverySeconds = 2;
        fs.writeFileSync(configPath, JSON.stringify(current, null, 2), 'utf8');
        app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: [] });
        if (liveAgentProcess) stopLiveAgent();
        const started = startLiveAgent();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, configured: true, running: started, openAtLogin: true,
          message: started ? 'Código guardado. Se inició el lector ETS2LA en segundo plano.' : 'Código guardado. No se pudo iniciar el lector ETS2LA; revisá el registro de telemetría.', logPath: path.join(app.getPath('userData'), 'live-agent', 'agent.log'), outputLogPath: path.join(app.getPath('userData'), 'live-agent', 'agent-output.log') }));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message || 'No se pudo guardar la vinculación.' }));
      }
      return;
    }
    if (req.method === 'POST' && pathname === '/desktop/telemetry/install') {
      try {
        const gamePath = findEts2Install();
        let selectedPath = gamePath;
        if (!selectedPath) {
          const result = await dialog.showOpenDialog(mainWindow, { title: 'No encontré ETS2 automáticamente. Seleccioná su carpeta una sola vez.', properties: ['openDirectory'] });
          if (result.canceled || !result.filePaths[0]) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ cancelled: true }));
            return;
          }
          selectedPath = result.filePaths[0];
        }
        const gameExe = path.join(selectedPath, 'bin', 'win_x64', 'eurotrucks2.exe');
        if (!fs.existsSync(gameExe)) throw new Error('No encuentro ETS2 en la carpeta detectada. Seleccioná la carpeta principal del juego.');
        const bundledScriptPath = path.join(root, 'live-agent', 'INSTALAR-SCS-TELEMETRIA.ps1');
        if (!fs.existsSync(bundledScriptPath)) throw new Error('No se encontró el instalador de telemetría dentro de KAPIBARA.');
        const agentDir = path.join(app.getPath('userData'), 'live-agent');
        fs.mkdirSync(agentDir, { recursive: true });
        const scriptPath = path.join(agentDir, 'INSTALAR-SCS-TELEMETRIA.ps1');
        const statusPath = path.join(agentDir, 'install-status.json');
        fs.copyFileSync(bundledScriptPath, scriptPath);
        try { fs.unlinkSync(statusPath); } catch {}
        fs.writeFileSync(statusPath, JSON.stringify({ pending: true, message: 'Preparando instalación y comprobando permisos de Windows…', startedAt: new Date().toISOString() }), 'utf8');
        const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-GamePath', selectedPath, '-Silent', '-StatusPath', statusPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let stderr = '';
        let stdout = '';
        child.stdout?.on('data', chunk => { stdout = (stdout + chunk.toString()).slice(-2000); });
        child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
        child.on('error', error => {
          fs.writeFileSync(statusPath, JSON.stringify({ ok:false, pending:false, message:`No se pudo iniciar el instalador de Windows: ${error.message}` }), 'utf8');
        });
        child.on('exit', code => {
          let current = {};
          try { current = JSON.parse(fs.readFileSync(statusPath, 'utf8')); } catch {}
          if (current.pending || (!current.ok && !current.message)) {
            if (current.ok !== true) {
              current = { ok:false, pending:false, message: code === 0 ? 'El instalador terminó sin confirmar la copia del motor ETS2LA.' : `Falló el instalador (código ${code}).`, details: [current.details, stderr.trim(), stdout.trim()].filter(Boolean).join('\n'), stage: current.stage || 'proceso de instalación', logPath: current.logPath || path.join(agentDir, 'install-debug.log') };
              fs.writeFileSync(statusPath, JSON.stringify(current), 'utf8');
            }
          }
          if (current.ok === true) {
            setTimeout(() => { if (!liveAgentProcess) startLiveAgent(); }, 1200);
          }
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, started: true, detected: Boolean(gamePath), message: `Instalador iniciado. ${gamePath ? 'ETS2 fue detectado automáticamente.' : 'Se seleccionó la carpeta de ETS2.'} Si Windows solicita permiso, elegí Sí.` }));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message || 'No se pudo iniciar la instalación.' }));
      }
      return;
    }
    if (req.method === 'GET' && pathname === '/desktop/telemetry/install-status') {
      const statusPath = path.join(app.getPath('userData'), 'live-agent', 'install-status.json');
      let status = { pending: true };
      try { status = JSON.parse(fs.readFileSync(statusPath, 'utf8')); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(status));
      return;
    }
    if (req.method === 'POST' && pathname === '/desktop/startup') {
      try {
        const body = await readBody(req);
        const enabled = Boolean(body?.enabled);
        app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: [] });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, openAtLogin: app.getLoginItemSettings().openAtLogin }));
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: error.message || 'No se pudo cambiar el inicio automático.' }));
      }
      return;
    }
    res.writeHead(404); res.end('Not found'); return;
  }

  if (pathname.startsWith('/api/')) {
    // Desktop keeps its local UI but sends every API request to the same hosted backend as the web app.
    const remoteBase = (process.env.KAPIBARA_API_URL || 'https://kapibara-windows.vercel.app').replace(/\/$/, '');
    try {
      const headers = { 'content-type': req.headers['content-type'] || 'application/json' };
      if (req.headers.cookie) headers.cookie = req.headers.cookie;
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
      const upstream = await fetch(`${remoteBase}${req.url}`, {
        method: req.method, headers,
        body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
        redirect: 'manual'
      });
      for (const name of ['content-type', 'content-disposition', 'cache-control', 'set-cookie']) {
        const value = upstream.headers.get(name);
        if (value) res.setHeader(name, value);
      }
      res.statusCode = upstream.status;
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      console.error('[KAPIBARA] Error conectando con el servidor online:', error);
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'No se pudo conectar con KAPIBARA online. Revisá tu conexión a Internet.' }));
    }
    return;
  }

  let requested = pathname === '/' ? '/index.html' : pathname;
  const file = path.resolve(root, 'public', `.${requested}`);
  const publicRoot = path.resolve(root, 'public') + path.sep;
  if (!file.startsWith(publicRoot)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('No encontrado'); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

async function startServer() {
  // Store application data in the user's persistent Windows profile, not a temporary folder.
  process.env.TK_DATA_DIR = path.join(app.getPath('userData'), 'data');
  process.env.AUTH_SECRET ||= 'kapibara-local-desktop-session-secret-change-before-distribution';
  server = http.createServer((req, res) => { void handle(req, res); });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}


function findEts2Install() {
  if (process.platform !== 'win32') return null;
  const candidates = [];
  const addLibrary = library => {
    if (!library) return;
    candidates.push(path.join(library, 'steamapps', 'common', 'Euro Truck Simulator 2'));
  };
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]) {
    if (!base) continue;
    const steam = path.join(base, 'Steam');
    addLibrary(steam);
    const vdf = path.join(steam, 'steamapps', 'libraryfolders.vdf');
    try {
      const contents = fs.readFileSync(vdf, 'utf8');
      for (const match of contents.matchAll(/"path"\s*"([^"]+)"/gi)) addLibrary(match[1].replace(/\\\\/g, '\\'));
    } catch {}
  }
  for (const drive of ['C:', 'D:', 'E:', 'F:', 'G:']) {
    addLibrary(path.join(drive, 'SteamLibrary'));
    addLibrary(path.join(drive, 'Steam'));
  }
  return candidates.find(candidate => fs.existsSync(path.join(candidate, 'bin', 'win_x64', 'eurotrucks2.exe'))) || null;
}

function startLiveAgent() {
  if (process.platform !== 'win32' || liveAgentProcess) return Boolean(liveAgentProcess);
  const sourceDir = path.join(root, 'live-agent');
  const agentDir = path.join(app.getPath('userData'), 'live-agent');
  const scriptSource = path.join(sourceDir, 'KAPIBARA-ETS2LA-BRIDGE.py');
  const exampleSource = path.join(sourceDir, 'config.json.example');
  const scriptPath = path.join(agentDir, 'KAPIBARA-ETS2LA-BRIDGE.py');
  const configPath = path.join(agentDir, 'config.json');
  try {
    fs.mkdirSync(agentDir, { recursive: true });
    if (fs.existsSync(scriptSource)) fs.copyFileSync(scriptSource, scriptPath);
    if (!fs.existsSync(configPath) && fs.existsSync(exampleSource)) fs.copyFileSync(exampleSource, configPath);
    if (!fs.existsSync(scriptPath) || !fs.existsSync(configPath)) return false;
    const runtimeDir = path.join(app.getPath('userData'), 'telemetry-runtime');
    const pythonExe = path.join(runtimeDir, 'python.exe');
    if (!fs.existsSync(pythonExe)) { fs.appendFileSync(path.join(agentDir, 'agent.log'), `[${new Date().toISOString()}] Falta el motor ETS2LA. Instalá la telemetría desde la app.\n`, 'utf8'); return false; }
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const token = String(config.driverToken || '').trim();
    if (!token || token.startsWith('PEGAR_AQUI')) return false;
    liveAgentStopping = false;
    liveAgentLog = path.join(agentDir, 'agent.log');
    fs.appendFileSync(liveAgentLog, `\n[${new Date().toISOString()}] KAPIBARA inicia lector ETS2LA. Script: ${scriptPath}\n`, 'utf8');
    const outputLogPath = path.join(agentDir, 'agent-output.log');
    const outputLog = fs.createWriteStream(outputLogPath, { flags: 'a' });
    const child = spawn(pythonExe, ['-u', scriptPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], cwd: agentDir });
    if (child.stdout) child.stdout.pipe(outputLog, { end: false });
    if (child.stderr) child.stderr.pipe(outputLog, { end: false });
    child.once('spawn', () => {
      try { fs.appendFileSync(liveAgentLog, `[${new Date().toISOString()}] Windows confirmó que el lector ETS2LA inició (PID ${child.pid}).\n`, 'utf8'); } catch {}
    });
    liveAgentProcess = child;
    child.on('error', error => {
      try { fs.appendFileSync(liveAgentLog, `\n[${new Date().toISOString()}] ERROR al iniciar el lector ETS2LA: ${error.stack || error.message}\n`, 'utf8'); } catch {}
      outputLog.end();
      if (liveAgentProcess === child) liveAgentProcess = null;
      if (!child._kapibaraExpectedStop) scheduleLiveAgentRestart();
    });
    child.on('exit', (code, signal) => {
      try { fs.appendFileSync(liveAgentLog, `\n[${new Date().toISOString()}] El agente terminó (código ${code}, señal ${signal || 'ninguna'}).\n`, 'utf8'); } catch {}
      outputLog.end();
      if (liveAgentProcess === child) liveAgentProcess = null;
      if (!child._kapibaraExpectedStop) scheduleLiveAgentRestart();
    });
    return true;
  } catch (error) {
    console.error('[KAPIBARA LIVE] No se pudo iniciar el agente:', error);
    return false;
  }
}

function scheduleLiveAgentRestart() {
  if (liveAgentStopping || isQuitting || liveAgentRestartTimer) return;
  liveAgentRestartTimer = setTimeout(() => {
    liveAgentRestartTimer = null;
    startLiveAgent();
  }, 5000);
}

function stopLiveAgent() {
  liveAgentStopping = true;
  if (liveAgentRestartTimer) { clearTimeout(liveAgentRestartTimer); liveAgentRestartTimer = null; }
  if (liveAgentProcess && !liveAgentProcess.killed) {
    liveAgentProcess._kapibaraExpectedStop = true;
    try { liveAgentProcess.kill(); } catch {}
  }
  liveAgentProcess = null;
}

async function createWindow() {
  const port = await startServer();
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1024, minHeight: 700,
    title: 'KAPIBARA CEIBO LIVE',
    icon: path.join(root, 'public', 'carpinchito.ico'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  await mainWindow.loadURL(`http://127.0.0.1:${port}`);
  // Control visible only in the Windows desktop app.
  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.executeJavaScript(`(() => {
      if (document.getElementById('kapibara-desktop-update')) return;
      const button = document.createElement('button');
      button.id = 'kapibara-desktop-update'; button.type = 'button';
      button.textContent = '⟳ Buscar actualizaciones';
      Object.assign(button.style, { position:'fixed', right:'18px', bottom:'18px', zIndex:'2147483647',
        padding:'11px 16px', border:'1px solid rgba(255,255,255,.25)', borderRadius:'10px',
        background:'#123d63', color:'#fff', font:'600 13px Segoe UI,sans-serif', cursor:'pointer',
        boxShadow:'0 4px 18px rgba(0,0,0,.28)' });
      button.addEventListener('click', async () => {
        const original = button.textContent; button.disabled = true; button.textContent = 'Comprobando...';
        try {
          const response = await fetch('/desktop/update-check', { cache:'no-store' });
          const result = await response.json();
          if (!response.ok || !result.ok) throw new Error(result.error || 'No se pudo comprobar la versión.');
          if (result.upToDate) alert('KAPIBARA está actualizado.\\nVersión instalada: ' + result.currentVersion);
          else if (confirm('Hay una versión nueva de KAPIBARA.\\nInstalada: ' + result.currentVersion +
            '\\nDisponible: ' + result.latestVersion + '\\n\\n¿Querés abrir la página para descargarla?'))
            window.open(result.releaseUrl, '_blank', 'noopener');
        } catch (error) { alert(error.message || 'Error al buscar actualizaciones.'); }
        finally { button.disabled = false; button.textContent = original; }
      });
      document.body.appendChild(button);
    })();`).catch(error => console.error('[KAPIBARA] No se pudo mostrar el botón de actualización:', error));
  });
  startLiveAgent();

  mainWindow.on('close', (event) => {
    if (!isQuitting && process.platform === 'win32') { event.preventDefault(); mainWindow.hide(); createTray(); }
  });

  // Minimizar oculta la ventana y deja KAPIBARA ejecutándose en el área de notificación.
  mainWindow.on('minimize', (event) => {
    event.preventDefault();
    mainWindow.hide();
    createTray();
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

function showMainWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray || process.platform !== 'win32') return;
  const iconPath = path.join(root, 'public', 'carpinchito.png');
  const trayImage = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(trayImage);
  tray.setToolTip('KAPIBARA - sigue ejecutándose en segundo plano');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir KAPIBARA', click: showMainWindow },
    { type: 'separator' },
    { label: 'Salir de KAPIBARA', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', showMainWindow);
}

app.whenReady().then(createWindow).catch(async error => {
  console.error(error);
  await dialog.showMessageBox({ type: 'error', title: 'KAPIBARA CEIBO LIVE', message: 'No se pudo iniciar la aplicación.', detail: error.message });
  app.quit();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { isQuitting = true; stopLiveAgent(); if (tray) { tray.destroy(); tray = null; } if (server) server.close(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });
