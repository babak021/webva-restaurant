// Static demo shim: answers the app's /api calls from a recorded snapshot (demo-data.js). Nothing leaves the browser.
(() => {
  const D = window.__DEMO_DATA || {};
  try { sessionStorage.setItem('token', 'demo'); sessionStorage.setItem('role', 'admin'); } catch { /* storage blocked */ }
  const real = window.fetch.bind(window);
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const reply = (e) => new Response(e.e ? bytes(e.b) : e.b, { status: e.s, headers: { 'content-type': e.t || 'application/json' } });
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  let last = 0;
  window.fetch = async (input, init = {}) => {
    const u = new URL(typeof input === 'string' ? input : input.url, location.href);
    const i = u.pathname.indexOf('/api/');
    if (i < 0) return real(input, init);
    const method = (init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    const path = u.pathname.slice(i + 4);
    if (method !== 'GET') {
      if (path === '/login') return json({ token: 'demo', role: 'admin' });
      if (Date.now() - last > 4000 && typeof toast === 'function') { last = Date.now(); toast('نسخه دمو: تغییرات ذخیره نمی‌شود'); }
      return json({ ok: true });
    }
    const hit = D[path + u.search] || D[path] || D[Object.keys(D).find((k) => k.split('?')[0] === path)];
    return hit ? reply(hit) : json({ error: 'demo_unavailable' }, 404);
  };
})();
