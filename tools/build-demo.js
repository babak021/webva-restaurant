#!/usr/bin/env node
// Builds the static demo (GitHub Pages): the real app/ui + recorded API snapshot + fetch shim -> demo/
// Usage: node tools/build-demo.js   (snapshot: tools/demo-snapshot.json, re-record with tools/capture-demo.mjs)
const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..'), out = path.join(root, 'demo');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'app/ui'), out, { recursive: true });
fs.writeFileSync(path.join(out, 'demo-data.js'), 'window.__DEMO_DATA=' + fs.readFileSync(path.join(__dirname, 'demo-snapshot.json'), 'utf8') + ';');
fs.copyFileSync(path.join(__dirname, 'demo-shim.js'), path.join(out, 'demo-shim.js'));
const tags = '<script src="demo-data.js"></script><script src="demo-shim.js"></script>\n';
for (const f of fs.readdirSync(out).filter((x) => x.endsWith('.html'))) {
  const p = path.join(out, f);
  let h = fs.readFileSync(p, 'utf8').replace('<base href="/">', '<base href="./">').replace(/(src|href)="\/(?!\/)/g, '$1="'); // Pages serves under /<repo>/
  h = h.replace('<script', tags + '<script');
  fs.writeFileSync(p, h);
}
// absolute asset paths -> relative; QR menu takes its table code from ?t= (Pages has no /m/<code> route)
const sub = (f, a, b) => { const q = path.join(out, f); fs.writeFileSync(q, fs.readFileSync(q, 'utf8').replace(a, b)); };
sub('views1.js', '`/img/', '`img/');
sub('qr.js', "location.pathname.split('/').pop()", "new URLSearchParams(location.search).get('t') || location.pathname.split('/').pop()");
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log('demo built:', out);
