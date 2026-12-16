# Theme Studio — Basic / Advanced / Online Theme Builder

Three independent design methods, one Theme Engine, one internal renderer. Nothing in this document
claims an external integration that has not been verified against the vendor's own published material.

## Where it lives

| Layer | File |
|---|---|
| Theme engine, presets, envelope format, importer validator, display mode | `app/server/themes.js` |
| REST API (`/api/themes/*`) | `app/server/routes/themes.js` |
| Migration 18 (themes, theme_versions, theme_imports, `invoice_items.round_no`, `order_submits`) | `app/server/db.js` |
| Panel UI (methods, advanced editor, gallery, online builder, display mode) | `app/ui/views6.js` |
| Basic editor (existing studio) | `app/ui/views4.js` (`designer`, exposed as `V._basicDesigner`) |
| Customer renderer | `app/ui/qr.js` + `app/ui/qr.css` |

## Storage and flow

* `themes` — one row per theme: `config` is the flat, whitelisted renderer config (JSON).
* `theme_versions` — append-only version history (create, save, publish, restore).
* `theme_imports` — audit trail of every import attempt with its validation report.
* `settings.active_theme_id` points at the published theme; `settings.menu_theme` mirrors its config
  so the legacy basic editor and older snapshots keep working.
* Publish is the only operation that changes what customers see. Drafts and imports never reach the
  public page until an administrator publishes them.

## Theme config (renderer contract)

Only these keys ever reach the customer page — everything else is dropped by `cleanTheme`:

`template, mode, primary, accent, bg, card, text, radius, font, card_style, img_shape, price_style,
nav_style, density, hero_style, bg_style, align, currency, cover, title, tagline, footer_note,
show_images, show_desc, show_prep, show_badges, show_search, show_quick, columns, shadow, section_order`

* `shadow` — `none | soft | strong` (card elevation on the customer page).
* `section_order` — comma list of `hero, search, nav, items, footer`; unknown keys are dropped and
  missing ones appended, so the result is always a full permutation. It only changes **display
  order**; a section can never be detached from its data source.

## Import / export format (`webva-theme` v1)

```json
{
  "format": "webva-theme",
  "schema_version": 1,
  "theme": { "name": "…", "family": "custom" },
  "layout":     { "template": "cards", "columns": 2, "card_style": "elevated", "img_shape": "wide",
                  "nav_style": "pills", "hero_style": "gradient", "density": "normal", "align": "right",
                  "shadow": "soft", "section_order": "hero,search,nav,items,footer" },
  "colors":     { "mode": "dark", "primary": "#6c5ce7", "accent": "#00e5a3", "bg": "", "card": "", "text": "", "bg_style": "solid" },
  "typography": { "font": "md", "price_style": "text", "currency": "تومان" },
  "components": { "show_images": true, "show_desc": true, "show_prep": true, "show_badges": true, "show_search": true, "show_quick": true },
  "spacing":    { "radius": "md" },
  "assets":     { "cover": "" },
  "text":       { "title": "", "tagline": "", "footer_note": "" },
  "animation":  { "transitions": "subtle", "reduced_motion": true }
}
```

`GET /api/themes/:id/export` produces this file; `POST /api/themes/import` consumes it.

### Validation rules (Template Importer)

1. JSON parse with a 256 KB cap; wrong root type → `invalid_structure`.
2. Unknown top-level keys and unknown group members → reported in `unsupported`, ignored.
3. `format` must be `webva-theme`; `schema_version` above 1 → `unsupported_schema_version`.
4. Any value matching `<script`, `javascript:`, `data:text/html`, `vbscript:`, `<iframe`, `<object`,
   `<embed`, or inline `on*=` handlers → whole import rejected (`unsafe_content`), nothing saved.
5. Colours must be `#rrggbb`; enums must be in the whitelist; `cover` only `''` or `/uploads/<file>`
   (an external image URL is dropped with a warning — the public renderer never fetches third-party hosts).
6. Result is compiled to the flat config and stored as a **draft**; a report (`errors`, `warnings`,
   `unsupported`) is returned and logged in `theme_imports`.
7. The payload is never executed, never stored as HTML/CSS/JS, and never served to customers.

## Presets

Five families × three variations = 15 built-in themes (`modern, traditional, minimal, luxury, dark`).
Creating from a preset copies its config into a new draft row; publishing makes it the menu theme.

## Display modes (administrator only)

`GET/PUT /api/themes/display-mode` — `display` or `display_order`.

* Stored in `settings.menu_display_mode` with a monotonic `menu_display_mode_ver`; each change is audited
  (`menu.display_mode`) and mirrored to the `qr_order` module flag.
* Enforced in the backend: `POST /api/public/order/:code` returns `403 display_only` before touching the
  database, regardless of what the page shows.
* `GET /api/public/menu/:code` returns `display_mode`, `can_order`, `has_open_bill`, `open_bill`.

## QR ordering flow

1. Scan → `GET /api/public/menu/:code` → table, zone, `has_open_bill`.
2. If a bill is open and ordering is enabled, the page shows **«افزودن سفارش به سفارش قبلی»** before the menu.
3. Submit → `POST /api/public/order/:code` with a `submit_key` (client-generated per submission).
   Same key twice = same order (`200 duplicate: true`, no second round, no duplicate printing).
4. Each submission is stored as a round (`invoice_items.round_no`) on the table's single open invoice.
   The cashier sees rounds 1, 2, 3… under the same bill.

## External platform evaluation — Menelier (verified 2026-11-16)

Source: <https://www.menelier.com/en/> public site and FAQ.

* Pro plan advertises *scoped API access and signed webhooks* for restaurants, menus, dish catalog,
  approvals, publishing, history, templates and analytics.
* The same FAQ states: *graphic canvas objects always remain inside Atelier* — the design layer is not exportable.
* No public developer documentation exists (`/api`, `/developers`, `docs.menelier.com` do not resolve),
  so no endpoint, scope or payload format could be verified.
* User-facing exports are PDF/PNG and a hosted online menu, not a structured theme file.

**Conclusion implemented in this codebase:** `GET /api/themes/platforms` reports Menelier with
`integration: "link_only"`, `theme_export: false`. The panel opens the platform in a browser and offers
the standard-file import path. No API call, token, webhook or "sync" is simulated. A real API integration
requires: Pro subscription, credentials issued by Menelier, written confirmation of a template/theme read
scope, and a documented payload — then it becomes a new adapter in `app/server/themes.js`.

## Local / Online independence

Published themes are stored as internal config rows; the customer page renders from the local API only.
Outages of any external design tool cannot affect the published menu, and the basic/advanced editors do
not depend on it at all. The webva.ir footer/placeholder branding is ours, not a third party's.

## Publishing channels (LocalSync / OnlineSync)

| Piece | Where |
|---|---|
| Snapshot builder, change detection, outbox, publisher, statuses | `app/server/sync.js` |
| REST (`/api/sync/*`) | `app/server/routes/sync.js` |
| Migration 19: `menu_snapshots`, `sync_channel_state`, `sync_events` | `app/server/db.js` |
| Panel tab «انتشار و همگام‌سازی» | `app/ui/views6.js` |

* **Local** — `ensureLocal(db)` hashes the live customer payload (restaurant, display mode, theme,
  public category tree). Unchanged → the existing active snapshot is served. Changed → a new immutable
  version row, the previous one becomes `superseded`, and an `online` event is queued. `GET /api/public/menu/:code`
  serves that snapshot (`menu_version` in the response), so customers always get the last valid version.
* **Online** — the outbox drains in order to the administrator's HTTPS endpoint, one POST per event,
  body = `{ version, hash, payload }`, header `x-webva-signature` = HMAC-SHA256(token, exact body).
  2xx → `synced`; anything else → `failed` with the error and the queue stops (order preserved) until
  `/api/sync/retry`. No endpoint configured → `connection: offline`, `sync_status: not_configured`,
  events stay `pending` — never a fake success.
* A 60-second timer in `createApp` refreshes the local snapshot and drains the outbox (skipped for
  `:memory:` test databases). `/api/sync/now` does it on demand.
* Statuses per channel: `connection` (`ok | failing | offline`) + `sync_status`
  (`synced | pending | failed | not_configured`), active version, last sync time, pending/failed counts, last error.
* Token handling: `GET /api/sync/settings` returns `has_token` only; the value is never sent back.
  `PUT` requires `https://` (or `http://127.0.0.1|localhost` for local testing) and management role.
* QR per table now returns both addresses from one logical table: `{ local, online, url }`; `?channel=online`
  on `/api/tables/:id/qr.svg` encodes the public address when `public_base` is set.

## Acceptance run (Phase 9)

`tests/m20.test.js` — six acceptance tests, all green (whole suite: **161/161**):

1. **Many phones, one table** — 5 distinct phones + 3 retries of the same `submit_key` fired in parallel:
   one invoice, rounds 1–5, retries answered `duplicate: true`, 5 item rows (no duplicates), a single open bill.
2. **Bill settlement round-trip** — settle via `POST /api/pos/invoices/:id/settle` → the QR page reports
   `has_open_bill: false` → the next order opens a *new* bill at round 1; the settled bill stays `settled`.
3. **Display-only beats an existing open bill** — order POST → `403 display_only`, menu reports `can_order: false`.
4. **Authorization** — anonymous `401`, cashier `403` on sync status/now/settings, display-mode, theme publish.
5. **Dashboard** — exposes active theme, display mode + version, table/item counts, and both channel states.
6. **Payload validation** — `validatePayload` rejects broken structures (`invalid_categories`, `invalid_theme`,
   `invalid_display_mode`); an invalid build never replaces the active snapshot.

### Measured on the customer page (headless Chromium, 390×844, local server)

| Metric | Measured | Target |
|---|---|---|
| LCP | 368 ms (H1 hero) | ≤ 2500 ms |
| CLS | 0 | ≤ 0.1 |
| Tap → paint (add to order) | 22 ms | INP ≤ 200 ms |
| DOMContentLoaded | 101 ms | — |
| Resources / transfer | 6 files / 116 KB | — |

These are loopback numbers on a desktop CPU: they prove the renderer is lightweight, not that a mid-range
phone on 4G meets the targets. Re-measure with real devices and a throttled connection before claiming
field compliance.

### Panel surfaces

* Dashboard: «منوی مشتری» panel — active theme, display mode + its version, table/item counts, then one row
  per channel (status, active version, last sync, queue depth, error only when the channel actually failed).
* Kitchen screen: each item row carries its round («دور ۲»), so extra rounds are distinguishable while sharing
  one bill; the cashier invoice detail has a «دور» column.

## Published versions, rollback, printable QR sheet

* `GET /api/sync/versions[?channel=local|online]` — the immutable snapshot history per channel
  (`version`, `status: active | superseded`, hash, time). The online channel gets its own rows the moment a
  publish succeeds, so both channels have a real history.
* `POST /api/sync/versions/:id/activate` — re-points a channel at an older payload.
  * The local channel **refuses** (`409 live_changed`) when the live menu no longer hashes to that snapshot:
    serving yesterday's prices is worse than a failed rollback. Fix the data, or roll back the data itself.
  * The online channel re-publishes the stored payload (one signed POST) and reports the resulting status.
  * Neither path deletes anything: every version row stays, only the `active` flag moves.
* `GET /api/tables/qr-sheet?channel=local|online` — one print-ready A4 sheet (HTML with inline SVG QR codes) for
  every active table: name, section, address. The panel fetches it with the session token and opens a blob URL,
  so no token ever appears in a link. Management-only. With no `public_base` the online sheet says so instead of
  printing unusable URLs.
* Panel: the sync tab lists both channels' versions with an «فعال‌سازی» button per archived version, plus the two
  sheet buttons.

Ceiling: the sheet is one HTML document; hundreds of tables stay fine (browser pagination), but this is not a
PostScript/PDF generator — `ponytail:` swap in a PDF library only if a print shop demands exact A4 bleed.
