# License format (for the webva.ir license panel)

Token = `base64url(payloadJSON) + "." + base64url(Ed25519 signature over the ASCII bytes of the first part)`.

Payload: `{ "v": 1, "hwid": "HW-XXXXXXXXXXXXXXXX", "customer": "نام رستوران", "plan": "standard", "issued": "YYYY-MM-DD", "expires": "YYYY-MM-DD" | null }`

- `hwid`: the buyer copies it from Settings > License in the app. A token for another machine is rejected.
- `expires: null` = perpetual. A date = subscription; the app warns 7 days before and freezes after.
- Vendor setup (once): `openssl genpkey -algorithm ed25519 -out private.pem` (keep OFFLINE/secret) and
  `openssl pkey -in private.pem -pubout -out app/server/license_public.pem` (this public file is bundled into the installer).
- Issue a token: `node tools/sign-license.js private.pem HW-... "Restaurant" standard never`
- Until `license_public.pem` is bundled, activation answers `license_not_configured` and the app runs trial-only.
