// Central theme engine: one validated envelope format, presets, display mode, template importer.
// The public renderer only ever reads the flat, whitelisted `config` (see cleanTheme) — imported
// data is never executed, only mapped onto these keys.
const HEX = /^#[0-9a-fA-F]{6}$/;
const THEME_DEFAULT = { template: 'cards', mode: 'dark', primary: '#d4a24c', accent: '#f0cf8e', bg: '', card: '', text: '', radius: 'md', font: 'md', card_style: 'elevated', img_shape: 'square', price_style: 'text',
  nav_style: 'pills', density: 'normal', hero_style: 'gradient', bg_style: 'solid', align: 'right', currency: 'تومان', cover: '', title: '', tagline: '', footer_note: '',
  show_images: true, show_desc: true, show_prep: true, show_badges: true, show_search: true, show_quick: true, columns: 2,
  shadow: 'soft', section_order: 'hero,search,nav,items,footer' };
const OPT = { template: ['cards', 'list', 'grid', 'magazine'], mode: ['dark', 'light'], radius: ['none', 'sm', 'md', 'lg'], font: ['sm', 'md', 'lg'], card_style: ['elevated', 'outlined', 'flat', 'glass'],
  img_shape: ['square', 'round', 'wide'], price_style: ['text', 'pill'], nav_style: ['pills', 'underline', 'boxed'], density: ['compact', 'normal', 'spacious'],
  hero_style: ['gradient', 'solid', 'cover', 'minimal'], bg_style: ['solid', 'gradient', 'dots'], align: ['right', 'center'], shadow: ['none', 'soft', 'strong'] };
const SECTIONS_KEYS = ['hero', 'search', 'nav', 'items', 'footer'];
function cleanOrder(v) {
  if (typeof v !== 'string') return null;
  const got = [...new Set(v.split(',').map((s) => s.trim()).filter((k) => SECTIONS_KEYS.includes(k)))];
  if (!got.length) return null;
  return got.concat(SECTIONS_KEYS.filter((k) => !got.includes(k))).join(',');
}
const BOOL = ['show_images', 'show_desc', 'show_prep', 'show_badges', 'show_search', 'show_quick'];
const COLOR = ['primary', 'accent', 'bg', 'card', 'text'];
const TEXT = { title: 60, tagline: 100, footer_note: 120, currency: 10 };
const COVER = /^\/uploads\/[A-Za-z0-9._-]{1,80}$/;

function cleanTheme(b = {}) {
  const t = { ...THEME_DEFAULT };
  if (!b || typeof b !== 'object') return t;
  for (const k of Object.keys(OPT)) if (OPT[k].includes(b[k])) t[k] = b[k];
  for (const k of ['primary', 'accent']) if (HEX.test(b[k] || '')) t[k] = b[k];
  for (const k of ['bg', 'card', 'text']) if (b[k] === '' || HEX.test(b[k] || '')) t[k] = b[k] || '';
  for (const [k, n] of Object.entries(TEXT)) if (typeof b[k] === 'string') t[k] = b[k].trim().slice(0, n);
  if (typeof b.cover === 'string' && (b.cover === '' || COVER.test(b.cover))) t.cover = b.cover;
  for (const k of BOOL) if (typeof b[k] === 'boolean') t[k] = b[k];
  if ([1, 2].includes(Number(b.columns))) t.columns = Number(b.columns);
  const ord = cleanOrder(b.section_order); if (ord) t.section_order = ord;
  return t;
}

// ---- envelope <-> flat config. Envelope is the documented import/export format (webva-theme v1). ----
const SCHEMA_VERSION = 1;
const SECTIONS = {
  layout: { template: 'template', columns: 'columns', card_style: 'card_style', img_shape: 'img_shape', nav_style: 'nav_style', hero_style: 'hero_style', density: 'density', align: 'align', shadow: 'shadow', section_order: 'section_order' },
  colors: { mode: 'mode', primary: 'primary', accent: 'accent', bg: 'bg', card: 'card', text: 'text', bg_style: 'bg_style' },
  typography: { font: 'font', price_style: 'price_style', currency: 'currency' },
  components: { show_images: 'show_images', show_desc: 'show_desc', show_prep: 'show_prep', show_badges: 'show_badges', show_search: 'show_search', show_quick: 'show_quick' },
  spacing: { radius: 'radius' },
  assets: { cover: 'cover' },
  text: { title: 'title', tagline: 'tagline', footer_note: 'footer_note' },
};
const ALLOWED_TOP = ['format', 'schema_version', 'theme', 'layout', 'colors', 'typography', 'components', 'spacing', 'assets', 'text', 'animation', 'validation'];
const ANIMATION_OK = { transitions: ['none', 'subtle', 'smooth'], reduced_motion: [true, false] };

function toEnvelope(cfg, meta = {}) {
  const c = cleanTheme(cfg), out = { format: 'webva-theme', schema_version: SCHEMA_VERSION,
    theme: { id: meta.id ?? null, name: meta.name ?? 'تم بدون نام', version: meta.version ?? 1, family: meta.family ?? 'custom', variant: meta.variant ?? 1 } };
  for (const [group, map] of Object.entries(SECTIONS)) {
    out[group] = {};
    for (const [ek, fk] of Object.entries(map)) out[group][ek] = c[fk];
  }
  out.animation = { transitions: 'subtle', reduced_motion: true };
  out.validation = { validated: true, validated_at: new Date().toISOString(), schema_version: SCHEMA_VERSION };
  return out;
}

const DANGER = /(<script|<\/script|javascript:|data:text\/html|on[a-z]+\s*=|vbscript:|<iframe|<object|<embed)/i;
// Untrusted input -> {config, warnings, errors, unsupported}. Never echoes unknown keys into the config.
function fromEnvelope(raw, limit = { bytes: 262144, strings: 5000 }) {
  const warnings = [], errors = [], unsupported = [];
  let env = raw;
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw) > limit.bytes) return { config: { ...THEME_DEFAULT }, warnings, errors: ['file_too_large'], unsupported };
    try { env = JSON.parse(raw); } catch { return { config: { ...THEME_DEFAULT }, warnings, errors: ['invalid_json'], unsupported }; }
  }
  if (!env || typeof env !== 'object' || Array.isArray(env)) return { config: { ...THEME_DEFAULT }, warnings, errors: ['invalid_structure'], unsupported };
  if (JSON.stringify(env).length > limit.bytes) return { config: { ...THEME_DEFAULT }, warnings, errors: ['file_too_large'], unsupported };
  if (env.format !== undefined && env.format !== 'webva-theme') errors.push('unknown_format');
  if (env.schema_version !== undefined && Number(env.schema_version) > SCHEMA_VERSION) errors.push('unsupported_schema_version');
  for (const k of Object.keys(env)) if (!ALLOWED_TOP.includes(k)) { unsupported.push(k); warnings.push(`ignored_top_level:${k}`); }
  const flat = {}, used = new Set();
  for (const [group, map] of Object.entries(SECTIONS)) {
    const src = env[group];
    if (src === undefined) { warnings.push(`missing_section:${group}`); continue; }
    if (!src || typeof src !== 'object' || Array.isArray(src)) { errors.push(`invalid_section:${group}`); continue; }
    for (const [ek, fk] of Object.entries(map)) {
      if (!(ek in src)) continue;
      const v = src[ek];
      used.add(`${group}.${ek}`);
      if (typeof v === 'string' && DANGER.test(v)) { errors.push(`unsafe_value:${group}.${ek}`); continue; }
      if (typeof v === 'string' && v.length > limit.strings) { warnings.push(`truncated:${group}.${ek}`); continue; }
      if (COLOR.includes(fk) && v !== '' && !HEX.test(String(v))) { warnings.push(`invalid_color:${group}.${ek}`); continue; }
      flat[fk] = v;
    }
    for (const ek of Object.keys(src)) if (!(ek in map)) { unsupported.push(`${group}.${ek}`); warnings.push(`unsupported:${group}.${ek}`); }
  }
  if (env.animation && typeof env.animation === 'object') {
    for (const [k, allowed] of Object.entries(ANIMATION_OK)) {
      if (!(k in env.animation)) continue;
      if (!allowed.includes(env.animation[k])) { unsupported.push(`animation.${k}`); warnings.push(`unsupported:animation.${k}`); }
    }
    for (const k of Object.keys(env.animation)) if (!ANIMATION_OK[k]) { unsupported.push(`animation.${k}`); warnings.push(`unsupported:animation.${k}`); }
  }
  for (const k of JSON.stringify(env).match(/(<script|javascript:|onerror\s*=|onload\s*=)/gi) ? ['markup'] : []) { errors.push('unsafe_content'); break; }
  const config = cleanTheme(flat);
  for (const fk of Object.values(SECTIONS).flatMap((m) => Object.values(m))) {
    if (fk in flat && flat[fk] !== config[fk] && !(COLOR.includes(fk) && flat[fk] === '')) warnings.push(`coerced:${fk}`);
  }
  if (errors.length) return { config: { ...THEME_DEFAULT }, warnings, errors, unsupported };
  return { config, warnings, errors, unsupported, name: typeof env.theme?.name === 'string' ? env.theme.name.trim().slice(0, 60) : null,
    family: typeof env.theme?.family === 'string' ? env.theme.family.trim().slice(0, 30) : null };
}

// ---- 5 families x 3 variations = 15 built-in themes ----
const FAMILIES = [
  { key: 'modern', title: 'مدرن' }, { key: 'traditional', title: 'سنتی' }, { key: 'minimal', title: 'مینیمال روشن' },
  { key: 'luxury', title: 'لاکچری' }, { key: 'dark', title: 'تیره' },
];
const V = {
  modern: [
    { name: 'مدرن روشن', c: { mode: 'light', template: 'cards', primary: '#2563eb', accent: '#0ea5a4', bg: '#f4f6fb', card: '#ffffff', text: '#111827', radius: 'md', font: 'md', card_style: 'elevated', img_shape: 'wide', columns: 2, nav_style: 'pills', hero_style: 'gradient', density: 'normal' } },
    { name: 'مدرن سبز', c: { mode: 'dark', template: 'grid', primary: '#00a86b', accent: '#ffd166', bg: '#0f1a17', card: '#16241f', text: '#eef7f2', radius: 'lg', card_style: 'glass', img_shape: 'square', nav_style: 'pills', hero_style: 'solid', bg_style: 'gradient' } },
    { name: 'مدرن مینیمال', c: { mode: 'light', template: 'list', primary: '#111827', accent: '#6b7280', bg: '#ffffff', card: '#fafafa', text: '#111827', radius: 'sm', card_style: 'outlined', img_shape: 'round', price_style: 'text', columns: 1, density: 'spacious' } },
  ],
  traditional: [
    { name: 'سنتی زعفرانی', c: { mode: 'dark', template: 'magazine', primary: '#b5651d', accent: '#e6b325', bg: '#1c1206', card: '#2a1c0c', text: '#f6e7cf', radius: 'sm', card_style: 'outlined', font: 'lg', hero_style: 'cover', align: 'right' } },
    { name: 'سنتی کاشی', c: { mode: 'light', template: 'cards', primary: '#0f5c8c', accent: '#c0392b', bg: '#f7f3e9', card: '#ffffff', text: '#22303c', radius: 'sm', card_style: 'elevated', img_shape: 'square', nav_style: 'boxed', bg_style: 'dots' } },
    { name: 'سنتی گرم', c: { mode: 'light', template: 'list', primary: '#8c3b1e', accent: '#d99a1e', bg: '#fbf5ec', card: '#ffffff', text: '#3b2a1e', radius: 'none', card_style: 'flat', columns: 1, density: 'compact' } },
  ],
  minimal: [
    { name: 'مینیمال ساده', c: { mode: 'light', template: 'list', primary: '#111111', accent: '#999999', bg: '#ffffff', card: '#ffffff', text: '#222222', radius: 'none', card_style: 'flat', img_shape: 'wide', columns: 1, nav_style: 'underline' } },
    { name: 'مینیمال کرم', c: { mode: 'light', template: 'list', primary: '#3f3f46', accent: '#b08968', bg: '#faf7f2', card: '#ffffff', text: '#27272a', radius: 'sm', card_style: 'outlined', columns: 1, density: 'spacious' } },
    { name: 'مینیمال دوستونه', c: { mode: 'light', template: 'grid', primary: '#18181b', accent: '#52525b', bg: '#f8f8f8', card: '#ffffff', text: '#18181b', radius: 'sm', card_style: 'flat', img_shape: 'square', nav_style: 'underline', density: 'compact' } },
  ],
  luxury: [
    { name: 'لاکچری طلایی', c: { mode: 'dark', template: 'magazine', primary: '#c9a227', accent: '#f2d98a', bg: '#0b0b0b', card: '#141414', text: '#f5efe2', radius: 'sm', card_style: 'glass', font: 'lg', hero_style: 'cover', density: 'spacious' } },
    { name: 'لاکچری مخملی', c: { mode: 'dark', template: 'cards', primary: '#7b1e3a', accent: '#d4af37', bg: '#120710', card: '#1d0d18', text: '#f3e9ee', radius: 'lg', card_style: 'elevated', img_shape: 'wide', nav_style: 'pills' } },
    { name: 'لاکچری سنگی', c: { mode: 'dark', template: 'grid', primary: '#9ca3af', accent: '#e5e7eb', bg: '#101214', card: '#181b1f', text: '#e8eaed', radius: 'none', card_style: 'outlined', img_shape: 'square', columns: 2, price_style: 'pill' } },
  ],
  dark: [
    { name: 'تیره نئون', c: { mode: 'dark', template: 'cards', primary: '#8b5cf6', accent: '#22d3ee', bg: '#0a0a12', card: '#141425', text: '#ecebff', radius: 'lg', card_style: 'glass', img_shape: 'square', nav_style: 'pills', bg_style: 'gradient' } },
    { name: 'تیره خاکستری', c: { mode: 'dark', template: 'list', primary: '#60a5fa', accent: '#34d399', bg: '#0f1115', card: '#171a20', text: '#e5e7eb', radius: 'md', card_style: 'elevated', columns: 1, density: 'compact' } },
    { name: 'تیره ذغالی', c: { mode: 'dark', template: 'magazine', primary: '#f97316', accent: '#facc15', bg: '#151210', card: '#201a16', text: '#f6ede4', radius: 'sm', card_style: 'flat', img_shape: 'wide', price_style: 'pill' } },
  ],
};
const PRESETS = FAMILIES.flatMap((f) => V[f.key].map((p, i) => ({
  id: `${f.key}-${i + 1}`, name: p.name, family: f.key, family_title: f.title, variant: i + 1, config: cleanTheme(p.c),
})));

// ---- storage helpers ----
function getActiveTheme(db) {
  try {
    const id = db.prepare("SELECT value FROM settings WHERE key='active_theme_id'").get()?.value;
    if (id) { const row = db.prepare("SELECT * FROM themes WHERE id=? AND status='published'").get(Number(id)); if (row) return JSON.parse(row.config); }
  } catch {}
  try { return cleanTheme(JSON.parse(db.prepare("SELECT value FROM settings WHERE key='menu_theme'").get()?.value || '{}')); } catch { return { ...THEME_DEFAULT }; }
}
const getTheme = getActiveTheme;

const MODES = ['display', 'display_order'];
const getDisplayMode = (db) => {
  const v = db.prepare("SELECT value FROM settings WHERE key='menu_display_mode'").get()?.value;
  if (MODES.includes(v)) return v;
  return db.prepare("SELECT enabled FROM module_flags WHERE key='qr_order'").get()?.enabled ? 'display_order' : 'display';
};
function setDisplayMode(db, mode) {
  const ver = Number(db.prepare("SELECT value FROM settings WHERE key='menu_display_mode_ver'").get()?.value || 0) + 1;
  db.transaction(() => {
    db.prepare("INSERT INTO settings(key,value) VALUES ('menu_display_mode',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(mode);
    db.prepare("INSERT INTO settings(key,value) VALUES ('menu_display_mode_ver',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(ver));
    db.prepare("INSERT INTO settings(key,value) VALUES ('qr_order',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(mode === 'display_order' ? '1' : '0');
    db.prepare("UPDATE module_flags SET enabled=? WHERE key='qr_order'").run(mode === 'display_order' ? 1 : 0);
  })();
  return { mode, version: ver };
}
const displayModeVersion = (db) => Number(db.prepare("SELECT value FROM settings WHERE key='menu_display_mode_ver'").get()?.value || 0);

// Basic/Advanced editor save: keep the published theme row and the legacy flat setting in step.
function saveActiveConfig(db, config, note = 'ویرایش') {
  const c = cleanTheme(config), json = JSON.stringify(c);
  const id = Number(db.prepare("SELECT value FROM settings WHERE key='active_theme_id'").get()?.value || 0) || null;
  const t = id ? db.prepare('SELECT * FROM themes WHERE id=?').get(id) : null;
  if (t && t.config === json) return c; // no-op save: no version inflation
  db.transaction(() => {
    db.prepare("INSERT INTO settings(key,value) VALUES ('menu_theme',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(json);
    if (t) {
      const v = t.version + 1;
      db.prepare('UPDATE themes SET config=?, version=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(json, v, t.id);
      db.prepare('INSERT INTO theme_versions(theme_id, version, config, note) VALUES (?,?,?,?)').run(t.id, v, json, note);
    }
  })();
  return c;
}

// External design platforms: only what was actually verified. No simulated integration.
const PLATFORMS = [{
  key: 'menelier', name: 'Menelier', url: 'https://www.menelier.com/en/', studio_url: 'https://atelier.menelier.com/',
  api: 'pro_scoped', theme_export: false, verified_at: '2026-11-16',
  notes: [
    'Public site states: Pro plan includes scoped API access and signed webhooks for restaurants, menus, dish catalog, approvals, publishing, history, templates and analytics.',
    'Same source states graphic canvas objects always remain inside Atelier — the design layer itself cannot be exported.',
    'No public developer documentation is published (no /api, /developers or docs host); no endpoint, token scope or payload format was verifiable.',
    'Exports offered to users are PDF/PNG (print, social) and a hosted online menu — not a structured theme file.',
  ],
  integration: 'link_only',
  import: 'standard_file',
  requirements: ['Menelier Pro subscription', 'API credentials issued by Menelier support', 'written confirmation of theme/template read scope'],
}];

module.exports = { THEME_DEFAULT, OPT, cleanTheme, toEnvelope, fromEnvelope, SCHEMA_VERSION, FAMILIES, PRESETS, getActiveTheme, getTheme, getDisplayMode, setDisplayMode, displayModeVersion, saveActiveConfig, MODES, PLATFORMS, HEX };