// Electron-only: renders a station ticket (Persian, RTL) off-screen and returns ESC/POS raster bytes for a thermal printer.
const { BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { ticketHtml, bitmapToEscpos } = require('./server/printing');

async function rasterize(ticket, width = 576) {
  const tmp = path.join(os.tmpdir(), `rst-ticket-${process.pid}-${Date.now()}.html`);
  fs.writeFileSync(tmp, ticketHtml(ticket, width, pathToFileURL(path.join(__dirname, 'ui', 'fonts.css')).href));
  const win = new BrowserWindow({ show: false, width, height: 400, useContentSize: true, webPreferences: { offscreen: false, sandbox: true, contextIsolation: true, javascript: true } });
  try {
    await win.loadFile(tmp);
    await win.webContents.executeJavaScript('document.fonts.ready.then(()=>0)');
    const height = await win.webContents.executeJavaScript('Math.ceil(document.documentElement.scrollHeight)');
    win.setContentSize(width, height);
    await new Promise((r) => setTimeout(r, 150));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width, height });
    const { width: w, height: h } = img.getSize();
    return bitmapToEscpos(img.toBitmap(), w, h);
  } finally { win.destroy(); fs.unlink(tmp, () => {}); }
}
module.exports = { rasterize };
