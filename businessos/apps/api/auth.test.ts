import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from './auth.ts';

test('password hash roundtrip', async () => {
  const h = await hashPassword('s3cret-pass');
  assert.match(h, /^scrypt\$/);
  assert.equal(await verifyPassword('s3cret-pass', h), true);
  assert.equal(await verifyPassword('wrong', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
});
