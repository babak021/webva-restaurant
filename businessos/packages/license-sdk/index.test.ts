import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { canonical, verifyLicense, effectiveNow, type LicensePayload } from './index.ts';

test('canonical sorts keys recursively, keeps array order', () => {
  assert.equal(canonical({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } }), '{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
});

const kp = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { privateKey, pub: publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64') };
};
const A = kp(), B = kp();
const base: LicensePayload = {
  licenseId: 'L1', customerId: 'C1', installationId: 'I1', planId: 'basic', status: 'active',
  activatedAt: '2026-01-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z',
  entitlements: { modules: ['sales'], maxDevices: 5, maxUsers: 10, maxBranches: 1, maxWarehouses: 2 },
};
const signed = (p: LicensePayload, k = A.privateKey) => ({ payload: p, signature: sign(null, Buffer.from(canonical(p)), k).toString('base64') });
const NOW = new Date('2026-06-01T00:00:00Z');

test('valid license is active', () => { assert.equal(verifyLicense(signed(base), [A.pub], 'I1', NOW).mode, 'active'); });
test('tampered payload is rejected', () => {
  const f = signed(base); f.payload = { ...f.payload, entitlements: { ...f.payload.entitlements, maxDevices: 99 } };
  assert.deepEqual(verifyLicense(f, [A.pub], 'I1', NOW), { mode: 'unlicensed', reason: 'bad_signature' });
});
test('signature from unknown key is rejected', () => { assert.equal(verifyLicense(signed(base, B.privateKey), [A.pub], 'I1', NOW).reason, 'bad_signature'); });
test('rotation key accepted', () => { assert.equal(verifyLicense(signed(base, B.privateKey), [A.pub, B.pub], 'I1', NOW).mode, 'active'); });
test('other installation is rejected', () => { assert.equal(verifyLicense(signed(base), [A.pub], 'I2', NOW).reason, 'installation_mismatch'); });
test('hardware mismatch is rejected when both sides have hwid', () => {
  assert.equal(verifyLicense(signed({ ...base, hwidHash: 'h1' }), [A.pub], 'I1', NOW, 'h2').reason, 'hardware_mismatch');
});
test('expired => read_only', () => { assert.equal(verifyLicense(signed(base), [A.pub], 'I1', new Date('2027-01-01T00:00:00Z')).mode, 'read_only'); });
test('suspended => read_only', () => { assert.equal(verifyLicense(signed({ ...base, status: 'suspended' }), [A.pub], 'I1', NOW).reason, 'suspended'); });
test('clock rollback cannot go behind last seen', () => {
  const last = new Date('2026-12-31T00:00:00Z');
  assert.equal(effectiveNow(new Date('2026-01-05T00:00:00Z'), last).toISOString(), last.toISOString());
  assert.equal(effectiveNow(NOW, new Date('2026-01-01T00:00:00Z')).toISOString(), NOW.toISOString());
});
test('garbage input never throws', () => { assert.equal(verifyLicense({ payload: base, signature: 'not-base64!!' }, [A.pub], 'I1', NOW).mode, 'unlicensed'); });


test('canonical rejects floating-point monetary values', () => {
  assert.throws(() => canonical({ amount_toman: 1250.5 }), /integer/);
});
test('canonical preserves exact integer toman as JSON-safe string', () => {
  assert.equal(canonical({ amount_toman: '9007199254740993' }), '{"amount_toman":"9007199254740993"}');
});
