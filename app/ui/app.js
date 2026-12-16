let currentView = 'dashboard';
const ICONS = { dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z', pos: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM2 10h20',
  orders: 'M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M10 3h4a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 12h6M9 16h6',
  tables: 'M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7', menu: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z',
  inventory: 'M16.5 9.4L7.5 4.2M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7zM3.3 7L12 12l8.7-5M12 22V12',
  accounting: 'M6 2h12a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14v4M8 18h.01M12 18h.01', reports: 'M18 20V10M12 20V4M6 20v-6',
  crm: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8', settings: 'M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4', logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9' };
function icon(d) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); return s; }
document.querySelectorAll('#sidebar button[data-view]').forEach((b) => b.prepend(icon(ICONS[b.dataset.view])));
$('#logout').prepend(icon(ICONS.logout));
document.querySelectorAll('#sidebar button[data-view],#logout').forEach((b) => { const t = b.textContent.trim(); const s = document.createElement('span'); s.className = 'lbl'; s.textContent = t; [...b.childNodes].forEach((n) => { if (n.nodeType === 3) n.remove(); }); b.append(s); b.title = t; });
const sideToggle = $('#sideToggle');
sideToggle.prepend(icon('M15 18l-6-6 6-6'));
// Sidebar rail: one persisted state, an honest aria-label, a tooltip per item while collapsed and Ctrl+B.
function setCollapsed(c, save = true) {
  const shell = $('#shell'); shell.classList.toggle('collapsed', c);
  sideToggle.setAttribute('aria-expanded', String(!c));
  sideToggle.setAttribute('aria-label', c ? 'باز کردن منو' : 'جمع کردن منو');
  sideToggle.title = c ? 'باز کردن منو (Ctrl+B)' : 'جمع کردن منو (Ctrl+B)';
  $('#sidebar').classList.toggle('rail', c);
  document.querySelectorAll('#sidebar button[data-view]').forEach((b) => { b.title = c ? (b.querySelector('.lbl')?.textContent || '') : (b.dataset.tip || (b.dataset.tip = b.querySelector('.lbl')?.textContent || '')); });
  if (save) { try { localStorage.setItem('sideCollapsed', c ? '1' : '0'); } catch {} }
}
sideToggle.addEventListener('click', () => setCollapsed(!$('#shell').classList.contains('collapsed')));
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'b' && !$('#shell').hidden && !document.querySelector('.overlay')) { e.preventDefault(); setCollapsed(!$('#shell').classList.contains('collapsed')); } });
try { const pref = localStorage.getItem('sideCollapsed'); if (pref === '1' || (pref === null && innerWidth < 1100)) setCollapsed(true, false); } catch {}
const loader = $('#loader');
function hideLoader() { loader.classList.add('done'); setTimeout(() => { loader.hidden = true; }, 500); }
function showLoader(t) { $('#loaderText').textContent = t || 'در حال بارگذاری…'; loader.hidden = false; requestAnimationFrame(() => loader.classList.remove('done')); }
const LEVEL = { bad: 'نیازمند اقدام', warn: 'توجه' };
async function loadNotif() {
  if (!state.token || $('#shell').hidden) return;
  try {
    const n = await api('GET', '/notifications'), c = $('#bellCnt');
    c.hidden = !n.total; c.textContent = n.total > 99 ? '۹۹+' : fa(n.total);
    $('#bell').classList.toggle('has', n.total > 0);
    $('#notif').replaceChildren(h('header', {}, h('b', {}, 'هشدارها و اعلان‌ها'), h('small', { class: 'muted' }, n.total ? fa(n.total) + ' مورد' : '')),
      n.items.length ? n.items.map((x) => h('button', { type: 'button', class: 'nitem ' + x.level, onclick: () => { $('#notif').hidden = true; show(x.view); } }, h('i'), h('span', {}, x.title), h('b', {}, fa(x.count)))) : h('p', { class: 'muted nempty' }, 'اعلان یا هشداری وجود ندارد'));
  } catch {}
}
// Panel is position:fixed and clamped to the viewport so it never opens off-screen (RTL bell sits at the screen edge).
function placeNotif() { const p = $('#notif'), r = $('#bell').getBoundingClientRect(), w = Math.min(340, innerWidth - 16); p.style.width = w + 'px'; p.style.top = Math.round(r.bottom + 10) + 'px'; p.style.left = Math.round(Math.min(Math.max(8, r.left + r.width / 2 - w / 2), innerWidth - w - 8)) + 'px'; p.style.maxHeight = Math.max(160, innerHeight - r.bottom - 24) + 'px'; }
$('#bell').addEventListener('click', (e) => { e.stopPropagation(); const p = $('#notif'); p.hidden = !p.hidden; if (!p.hidden) { placeNotif(); loadNotif(); } });
addEventListener('resize', () => { if (!$('#notif').hidden) placeNotif(); });
document.addEventListener('click', (e) => { if (!e.target.closest('.bellwrap')) $('#notif').hidden = true; });
setInterval(loadNotif, 10000);
// Live sync: one tiny request every 2.5s; when another device (waiter phone, QR customer, second PC) changed data, bell + live screens refresh at once.
let _rev = -1;
const LIVE = new Set(['pos', 'orders', 'tables']);
setInterval(async () => {
  if (!state.token || $('#shell').hidden || document.hidden) return;
  try { const { rev } = await api('GET', '/rev'); if (_rev !== -1 && rev !== _rev) { loadNotif(); if (LIVE.has(currentView) && V._live && !document.querySelector('.overlay,.opage,.jcal')) V._live(); } _rev = rev; } catch { /* offline: next tick */ }
}, 2500);
let setupLogoBase64 = null;

async function show(view) {
  currentView = view; V._live = null;
  document.querySelectorAll('.overlay,.jcal').forEach((o) => o.remove()); // dialogs never outlive the screen that opened them
  const sb = document.querySelector('#sidebar button[data-view=' + view + ']');
  $('#pageTitle').textContent = sb ? sb.textContent : '';
  $('#pageSub').textContent = $('#sidebarRestaurantName').textContent;
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== 'view-' + view));
  document.querySelectorAll('#sidebar button[data-view]').forEach((b) => { b.classList.toggle('active', b.dataset.view === view); if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const box = $('#view-' + view + ' .body');
  box.replaceChildren(h('p', { class: 'muted' }, 'در حال بارگذاری…'));
  try { await V[view](box); } catch (e) { box.replaceChildren(h('p', { class: 'muted' }, ERR[e.message] || ERR[e.data?.error] || 'خطا در بارگذاری')); }
}

async function loadShell() {
  const [mods, lic, comp] = await Promise.all([
    api('GET', '/modules'),
    api('GET', '/license/status'),
    fetch('/api/company/public').then((r) => r.json()).catch(() => null),
  ]);
  if (comp?.restaurant_name) {
    $('#sidebarRestaurantName').textContent = comp.restaurant_name;
    $('#avatarTxt').textContent = comp.restaurant_name.trim().charAt(0);
    $('#pageSub').textContent = comp.restaurant_name;
  }
  if (comp?.logo_data) { $('#avatarImg').src = comp.logo_data; $('#avatarImg').hidden = false; $('#avatarTxt').hidden = true; }
  if (comp?.logo_data) {
    $('#sidebarLogo').src = comp.logo_data;
    $('#sidebarLogo').hidden = false;
  }
  document.querySelectorAll('#sidebar button[data-view]').forEach((b) => {
    const m = mods.find((x) => x.key === b.dataset.view);
    b.hidden = m ? !(m.effective && m.roles.includes(state.role)) : false;
  });
  $('#licbar').hidden = !lic.warn;
  $('#licbar').textContent = lic.message || '';
  $('#licbar').className = lic.frozen ? 'banner bad' : 'banner warn';
}

async function forcePasswordChange() {
  $('#login').hidden = true; $('#shell').hidden = true;
  const f = h('form', { id: 'pwForm' }, h('h1', {}, 'تغییر رمز عبور'), h('p', { class: 'muted' }, 'برای امنیت، رمز پیش‌فرض باید تغییر کند.'),
    h('input', { name: 'current', type: 'password', placeholder: 'رمز فعلی', required: true, autocomplete: 'current-password' }),
    h('input', { name: 'next', type: 'password', placeholder: 'رمز جدید (حداقل ۸ کاراکتر)', required: true, minlength: 8, autocomplete: 'new-password' }),
    h('button', {}, 'ذخیره'), h('p', { id: 'pwErr', role: 'alert', style: 'color:#f85149' }));
  const wrap = h('div', { id: 'pwWrap' }, f); document.body.append(wrap);
  f.addEventListener('submit', async (e) => { e.preventDefault();
    try { await api('POST', '/me/password', formData(f)); wrap.remove(); enter(); } catch { $('#pwErr').textContent = 'رمز فعلی نادرست است یا رمز جدید معتبر نیست'; } });
}

async function enter() {
  showLoader('در حال ورود به پنل…');
  const me = await api('GET', '/me'); state.me = me;
  if (me.must_change_password) { hideLoader(); return forcePasswordChange(); }
  $('#setupWrap').hidden = true;
  $('#login').hidden = true;
  $('#shell').hidden = false;
  await loadPrefs();
  await loadShell();
  await show('dashboard'); loadNotif();
  hideLoader();
}

document.querySelectorAll('#sidebar button[data-view]').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
$('#logout').addEventListener('click', () => { sessionStorage.clear(); location.reload(); });

$('#btnGotoSetupForm').addEventListener('click', () => {
  $('#setupSplash').hidden = true;
  $('#setupForm').hidden = false;
});

function scaleImageFile(file, maxSide = 320) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w > h) { h = Math.round((h * maxSide) / w); w = maxSide; }
          else { w = Math.round((w * maxSide) / h); h = maxSide; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => resolve(e.target.result);
      img.src = e.target.result;
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

$('#setupLogoFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) { setupLogoBase64 = null; return; }
  try {
    setupLogoBase64 = await scaleImageFile(file, 300);
    if (setupLogoBase64) {
      $('#setupLogoPreview').replaceChildren(h('img', { src: setupLogoBase64, alt: 'لوگو' }));
    }
  } catch {
    setupLogoBase64 = null;
  }
});

$('#setupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = formData(e.target);
  const body = {
    username: (f.username || '').trim(),
    password: f.password || '',
    restaurant_name: (f.restaurant_name || '').trim(),
    phone: (f.phone || '').trim(),
    address: (f.address || '').trim(),
    logo: setupLogoBase64 || null,
  };
  $('#setupErr').textContent = '';
  try {
    const r = await fetch('/api/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    let j = {};
    try { j = await r.json(); } catch {}
    if (!r.ok) {
      $('#setupErr').textContent = j.message || ERR[j.error] || ('خطا در ثبت اطلاعات (' + (j.error || r.status) + ')');
      if (j.error === 'already_setup') {
        setTimeout(() => { $('#setupWrap').hidden = true; $('#login').hidden = false; }, 1800);
      }
      return;
    }
    $('#setupWrap').hidden = true;
    $('#login').hidden = false;
    $('#setupNotice').hidden = false;
    $('#setupNotice').textContent = 'اطلاعات اولیه با موفقیت ثبت شد. اکنون با مشخصات سوپر ادمین وارد شوید.';
    $('#loginTitle').textContent = body.restaurant_name;
    $('#sidebarRestaurantName').textContent = body.restaurant_name;
    if (body.logo) {
      $('#sidebarLogo').src = body.logo;
      $('#sidebarLogo').hidden = false;
    }
    $('#loginForm input[name=username]').value = body.username;
    $('#loginForm input[name=password]').focus();
  } catch (err) {
    $('#setupErr').textContent = 'خطا در برقراری ارتباط با سرور: ' + (err.message || err);
  }
});

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(formData(e.target)) });
  const j = await r.json();
  if (!r.ok) { $('#loginErr').textContent = r.status === 429 ? 'تلاش‌های ناموفق زیاد؛ ۱۵ دقیقه بعد دوباره تلاش کنید' : 'نام کاربری یا رمز اشتباه است'; $('#loginForm').classList.remove('shake'); void $('#loginForm').offsetWidth; $('#loginForm').classList.add('shake'); return; }
  state.token = j.token; state.role = j.role; sessionStorage.setItem('token', j.token); sessionStorage.setItem('role', j.role); enter();
});

fetch('/api/public/license').then((r) => r.json()).then((l) => { if (l.warn) $('#loginLic').textContent = l.message; });

async function init() {
  try {
    const s = await fetch('/api/setup/status').then((r) => r.json());
    if (s.required) {
      $('#login').hidden = true;
      $('#shell').hidden = true;
      $('#setupWrap').hidden = false;
      $('#setupSplash').hidden = false;
      $('#setupForm').hidden = true;
      hideLoader();
      return;
    }
  } catch (e) {}

  try {
    const c = await fetch('/api/company/public').then((r) => r.json());
    if (c?.restaurant_name) {
      $('#loginTitle').textContent = c.restaurant_name;
      $('#sidebarRestaurantName').textContent = c.restaurant_name;
    }
    if (c?.logo_data) {
      $('#sidebarLogo').src = c.logo_data;
      $('#sidebarLogo').hidden = false;
      $('#loginLogo').src = c.logo_data; $('#loginLogo').hidden = false;
    }
  } catch (e) {}

  if (state.token) enter(); else { $('#login').hidden = false; hideLoader(); }
}

init();
