// Electron shell: runs the Express server on LAN port 8800 and shows the panel on loopback. Data lives in %APPDATA% (never in the install dir).
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const https = require('node:https');
const path = require('node:path');
const fs = require('node:fs');
const { createApp } = require('./server/index.js');
const { rasterize } = require('./raster');

const PORT = Number(process.env.RESTAURANT_PORT || 8800);
if (!app.requestSingleInstanceLock()) app.quit();

app.whenReady().then(() => {
  const data = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(data, { recursive: true });
  // Pending restore (staged by the panel): keep a safety copy of the current DB, then swap in the chosen backup before anything opens it.
  const dbFile = path.join(data, 'restaurant.db'), stage = path.join(data, 'pending-restore.db');
  if (fs.existsSync(stage)) {
    try {
      fs.mkdirSync(path.join(data, 'backups'), { recursive: true });
      if (fs.existsSync(dbFile)) fs.copyFileSync(dbFile, path.join(data, 'backups', `backup-pre-restore-${Date.now()}.db`));
      for (const x of ['', '-wal', '-shm']) fs.rmSync(dbFile + x, { force: true });
      fs.renameSync(stage, dbFile);
    } catch (e) { dialog.showErrorBox('بازیابی پشتیبان', 'بازیابی انجام نشد: ' + e.message); }
  }
  const HTTPS_PORT = Number(process.env.RESTAURANT_HTTPS_PORT || 8801);
  // Self-update: download over HTTPS, verify the SHA-256 that the panel signed, then a detached script waits for this process to exit,
  // runs the NSIS installer silently into the SAME folder and starts the app again. Data lives in %APPDATA%, so it is untouched.
  const installUpdate = async (u) => {
    if (process.platform !== 'win32') throw new Error('windows_only');
    const crypto = require('node:crypto'), { spawn } = require('node:child_process'), dl = path.join(app.getPath('temp'), `RestaurantOS-Setup-${u.version}.exe`);
    const r = await fetch(u.url, { signal: AbortSignal.timeout(30 * 60e3) }); if (!r.ok) throw new Error('download_' + r.status);
    fs.writeFileSync(dl, Buffer.from(await r.arrayBuffer()));
    if (crypto.createHash('sha256').update(fs.readFileSync(dl)).digest('hex') !== u.sha256) { fs.rmSync(dl, { force: true }); throw new Error('hash_mismatch'); }
    const dir = path.dirname(process.execPath), bat = path.join(app.getPath('temp'), 'rs-update.cmd');
    fs.writeFileSync(bat, `@echo off\r\nping -n 4 127.0.0.1 >nul\r\n"${dl}" /S /D=${dir}\r\nstart "" "${process.execPath}"\r\ndel "${dl}"\r\n`);
    spawn('cmd.exe', ['/c', bat], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    app.exit(0);
  };
  // Phones reach the app over the LAN: Windows blocks inbound TCP until a rule exists. One elevated netsh (UAC prompt) opens the ports on all profiles.
  const openFirewall = (ports) => new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('windows_only'));
    const list = ports.filter((n) => Number.isInteger(n) && n > 0 && n < 65536).join(',');
    if (!list) return reject(new Error('no_ports'));
    const inner = `netsh advfirewall firewall delete rule name=RestaurantOS; netsh advfirewall firewall add rule name=RestaurantOS dir=in action=allow protocol=TCP localport=${list} profile=any`;
    require('node:child_process').execFile('powershell.exe', ['-NoProfile', '-Command', `Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-Command','${inner}'`], { windowsHide: true, timeout: 120000 }, (e) => (e ? reject(e) : resolve()));
  });
  const host = { stage, installUpdate, openFirewall, relaunch: () => { app.relaunch(); app.exit(0); },
    pickDir: async () => { const r = await dialog.showOpenDialog({ title: 'پوشه ذخیره پشتیبان', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; },
    pickFile: async () => { const r = await dialog.showOpenDialog({ title: 'انتخاب فایل پشتیبان', properties: ['openFile'], filters: [{ name: 'SQLite backup', extensions: ['db'] }] }); return r.canceled ? null : r.filePaths[0]; } };
  const server = createApp({ host, httpsPort: HTTPS_PORT,
    dbPath: path.join(data, 'restaurant.db'), uploadDir: path.join(data, 'uploads'), backupDir: path.join(data, 'backups'),
    stateDir: path.join(process.env.ProgramData || app.getPath('userData'), 'RestaurantOS'), enforcePasswordChange: true, enforceSetup: true, rasterize,
  }).listen(PORT, '0.0.0.0');
  // Phones need a secure context for the camera: serve the same app over HTTPS with a self-signed cert (kept in userData, 10y, LAN IPs in SAN).
  (async () => {
    try {
      // Cert SAN must cover the LAN IP phones will hit; regenerate when this machine's addresses changed (DHCP / new adapter).
      const certFile = path.join(data, 'tls.json'), lanIps = require('./server/util').lanIps();
      const ips = lanIps.map((a) => ({ type: 7, ip: a.ip })), stamp = lanIps.map((a) => a.ip).sort().join(',');
      let c = fs.existsSync(certFile) ? JSON.parse(fs.readFileSync(certFile, 'utf8')) : null;
      if (!c || c.ips !== stamp) {
        const g = await require('selfsigned').generate([{ name: 'commonName', value: 'RestaurantOS' }], { days: 3650, keySize: 2048, extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...ips] }] });
        c = { key: g.private, cert: g.cert, ips: stamp }; fs.writeFileSync(certFile, JSON.stringify(c), { mode: 0o600 });
      }
      https.createServer({ key: c.key, cert: c.cert }, server.listeners('request')[0]).listen(HTTPS_PORT, '0.0.0.0');
    } catch (e) { console.error('https', e.message); }
  })();
  server.on('error', (e) => { dialog.showErrorBox('سامانه مدیریتی رستوران', e.code === 'EADDRINUSE' ? `پورت ${PORT} در حال استفاده است.` : String(e)); app.quit(); });
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({ width: 1366, height: 820, title: 'سامانه مدیریتی رستوران', autoHideMenuBar: true, webPreferences: { contextIsolation: true, sandbox: true } });
  win.loadURL(`http://127.0.0.1:${PORT}/`);
  // Only real web links leave the app; file:/custom-scheme URLs never reach the OS handler, and the panel never navigates off its own origin.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${PORT}/`)) e.preventDefault(); });
  app.on('before-quit', () => server.close());
});
app.on('window-all-closed', () => app.quit());
