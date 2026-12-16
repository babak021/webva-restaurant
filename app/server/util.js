const os = require('node:os');
// VPN / VM / container adapters exist only on this machine: a phone scanning the QR can never reach them.
const VIRTUAL_IF = /^(vEthernet|VMware|VirtualBox|vboxnet|Hyper-V|Loopback|docker|br-|veth|virbr|tailscale|zt|wg|tun|tap|utun)/i;
// Every non-internal IPv4, best candidate first: real Wi-Fi/Ethernet before virtual, 192.168.x before 10.x before 172.16-31.
function lanIps() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) for (const a of list || []) {
    if (!a || a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
    out.push({ name, ip: a.address, virtual: VIRTUAL_IF.test(name) });
  }
  const rank = (a) => (a.virtual ? 100 : 0) + (a.ip.startsWith('192.168.') ? 0 : a.ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.ip) ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
// Address pinned in settings when auto-detect picks the wrong adapter (settings key net_ip).
let pinnedIp = null;
const setPinnedIp = (ip) => { pinnedIp = typeof ip === 'string' && /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) ? ip : null; };
const lanIp = () => { const all = lanIps(); return (all.find((a) => a.ip === pinnedIp) || all[0])?.ip || '127.0.0.1'; };
// Persian/Arabic digits + thousand separators -> ASCII integer string, or null if not a non-negative integer.
const FA = '۰۱۲۳۴۵۶۷۸۹', AR = '٠١٢٣٤٥٦٧٨٩';
function parseToman(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[۰-۹]/g, (c) => FA.indexOf(c)).replace(/[٠-٩]/g, (c) => AR.indexOf(c)).replace(/[,٬،\s]/g, '');
  return /^\d{1,15}$/.test(s) ? Number(s) : null;
}
const STATIONS = ['kitchen', 'bar', 'jigar', 'hookah'];
const str = (v, max = 200) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
// Iranian mobile -> 09xxxxxxxxx, or null.
function normalizeMobile(v) {
  if (typeof v !== 'string') return null;
  let s = v.replace(/[۰-۹]/g, (c) => FA.indexOf(c)).replace(/[٠-٩]/g, (c) => AR.indexOf(c)).replace(/[\s\-()]/g, '');
  s = s.replace(/^(\+98|0098|98)/, '0');
  if (/^9\d{9}$/.test(s)) s = '0' + s;
  return /^09\d{9}$/.test(s) ? s : null;
}
// Base URL phones use to reach the scanner page. HTTPS (self-signed, set by the shell) is required for camera access on a LAN.
function scanBase(req) {
  const hp = req.app.locals.httpsPort, ip = lanIp();
  if (hp && ip) return `https://${ip}:${hp}`;
  const host = String(req.headers.host || ''), loop = /^(127\.|localhost|\[::1\])/.test(host);
  return loop ? `http://${lanIp()}:${req.socket.localPort}` : `http://${host}`;
}
// Plain-HTTP LAN base for pages that need no camera (waiter app): phones skip the certificate warning.
function lanBase(req) {
  const host = String(req.headers.host || ''), loop = /^(127\.|localhost|\[::1\])/.test(host);
  return loop ? `http://${lanIp()}:${req.socket.localPort}` : `http://${host}`;
}
// round_half_up(a*b/d) for non-negative integers, exact (BigInt) even past 2^53.
const rdiv = (a, b, d) => Number((BigInt(a) * BigInt(b) * 2n + BigInt(d)) / (2n * BigInt(d)));
// Gregorian -> Jalali (JDF arithmetic algorithm, 33-year cycle; fine for 1300..1500 AP). Returns [jy, jm, jd].
function toJalali(gy, gm, gd) {
  const t = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let jy;
  if (gy > 1600) { jy = 979; gy -= 1600; } else { jy = 0; gy -= 621; }
  const g2 = gm > 2 ? gy + 1 : gy;
  let days = 365 * gy + Math.floor((g2 + 3) / 4) - Math.floor((g2 + 99) / 100) + Math.floor((g2 + 399) / 400) - 80 + gd + t[gm - 1];
  jy += 33 * Math.floor(days / 12053); days %= 12053;
  jy += 4 * Math.floor(days / 1461); days %= 1461;
  if (days > 365) { jy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
  return [jy, days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30), 1 + (days < 186 ? days % 31 : (days - 186) % 30)];
}
module.exports = { rdiv, toJalali, parseToman, STATIONS, str, normalizeMobile, lanIp, lanIps, setPinnedIp, scanBase, lanBase };
