const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const src = fs.readFileSync(__dirname + '/../app/ui/core.js', 'utf8');
const toWords = new Function(src.slice(src.indexOf('const _O'), src.indexOf('const groupDigits')) + '; return toWords;')();
test('Persian number to words (toman)', () => {
  const cases = { 0: 'صفر', 5: 'پنج', 11: 'یازده', 21: 'بیست و یک', 100: 'صد', 115: 'صد و پانزده', 1000: 'هزار', 2500: 'دو هزار و پانصد', 120000: 'صد و بیست هزار', 1250000: 'یک میلیون و دویست و پنجاه هزار', 2000000000: 'دو میلیارد', 1001001: 'یک میلیون و هزار و یک' };
  for (const [n, w] of Object.entries(cases)) assert.strictEqual(toWords(Number(n)), w, n);
  assert.strictEqual(toWords(-1), ''); assert.strictEqual(toWords('abc'), ''); assert.strictEqual(toWords(1e16), '');
});
