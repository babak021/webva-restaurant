#!/usr/bin/env node
// Reference signer for the webva.ir license panel. Run ONLY on the vendor side; the private key never ships with the app.
//   node tools/sign-license.js <private.pem> <HWID> "<customer>" <plan> [expires YYYY-MM-DD|never]
const crypto = require('node:crypto');
const fs = require('node:fs');
const [, , keyFile, hwid, customer, plan = 'standard', expires = 'never'] = process.argv;
if (!keyFile || !hwid || !customer) { console.error('usage: sign-license.js <private.pem> <HWID> "<customer>" [plan] [expires|never]'); process.exit(1); }
const b64u = (b) => Buffer.from(b).toString('base64url');
const payload = b64u(JSON.stringify({ v: 1, hwid, customer, plan, issued: new Date().toISOString().slice(0, 10), expires: expires === 'never' ? null : expires }));
const sig = crypto.sign(null, Buffer.from(payload), crypto.createPrivateKey(fs.readFileSync(keyFile)));
console.log(`${payload}.${b64u(sig)}`);
