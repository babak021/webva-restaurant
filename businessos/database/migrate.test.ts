import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { fromPglite } from '../apps/api/db.ts';
import { migrate } from './migrate.ts';

test('migrate is idempotent and seeds installation id', async () => {
  const db = fromPglite(new PGlite());
  const first = await migrate(db);
  assert.ok(first.includes('001_core.sql'));
  assert.deepEqual(await migrate(db), []);
  const r = await db.query<{ value: string }>(`SELECT value FROM settings WHERE key='installation_id'`);
  assert.match(r.rows[0].value, /^[0-9a-f-]{36}$/);
});
test('audit_logs is append-only', async () => {
  const db = fromPglite(new PGlite());
  await migrate(db);
  await db.query(`INSERT INTO audit_logs(action) VALUES ('x')`);
  await assert.rejects(db.query(`UPDATE audit_logs SET action='y'`), /append-only/);
  await assert.rejects(db.query(`DELETE FROM audit_logs`), /append-only/);
});
async function seeded() {
  const db = fromPglite(new PGlite());
  await migrate(db);
  await db.exec(`INSERT INTO businesses(name) VALUES ('T'); INSERT INTO branches(business_id,name) VALUES (1,'B');
    INSERT INTO warehouses(branch_id,name) VALUES (1,'W'); INSERT INTO products(sku,name,sale_price_toman) VALUES ('P1','p',1000);
    INSERT INTO stock_balances(warehouse_id,product_id,qty,avg_cost_toman) VALUES (1,1,10,600);`);
  return db;
}
test('unbalanced journal entry is rejected by DB', async () => {
  const db = await seeded();
  await db.query(`INSERT INTO journal_entries(description) VALUES ('t')`);
  await assert.rejects(db.query(`INSERT INTO journal_lines(entry_id,account_code,debit) VALUES (1,'1101',100)`), /unbalanced/);
  await db.query(`INSERT INTO journal_lines(entry_id,account_code,debit,credit) VALUES (1,'1101',100,0),(1,'4101',0,100)`);
});
test('stock cannot go negative', async () => {
  const db = await seeded();
  await assert.rejects(db.query(`UPDATE stock_balances SET qty = qty - 11`), (e: any) => e.code === '23514' || /check/i.test(String(e.message)));
});
