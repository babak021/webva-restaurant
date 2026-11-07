import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { fromPglite } from './db.ts';
import { migrate } from '../../database/migrate.ts';
import { createApp } from './app.ts';

test('account locks on fifth failed login and rejects correct password while locked', async () => {
  const db=fromPglite(new PGlite()); await migrate(db);
  const {app}=await createApp({db,adminPassword:'correct horse battery',licenseMode:'active'});
  for(let i=1;i<=5;i++) {
    const r=await app.inject({method:'POST',url:'/auth/login',payload:{username:'admin',password:'wrong password'}});
    assert.equal(r.statusCode,i===5?423:401);
  }
  const correct=await app.inject({method:'POST',url:'/auth/login',payload:{username:'admin',password:'correct horse battery'}});
  assert.equal(correct.statusCode,423);
  await app.close();
});
