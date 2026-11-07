import {test} from 'node:test'; import assert from 'node:assert/strict'; import {PGlite} from '@electric-sql/pglite'; import {fromPglite} from './db.ts'; import {migrate} from '../../database/migrate.ts'; import {createApp} from './app.ts';
test('sales return restores stock and reverses revenue and COGS atomically',async()=>{
 const db=fromPglite(new PGlite());await migrate(db);await db.exec(`INSERT INTO businesses(name) VALUES('T');INSERT INTO branches(business_id,name) VALUES(1,'B');INSERT INTO warehouses(branch_id,name) VALUES(1,'W');INSERT INTO products(sku,name,sale_price_toman) VALUES('A','Item',1000);INSERT INTO stock_balances(warehouse_id,product_id,qty,avg_cost_toman) VALUES(1,1,2,600);`);
 const {app}=await createApp({db,adminPassword:'correct horse battery',licenseMode:'active'});const l=await app.inject({method:'POST',url:'/auth/login',payload:{username:'admin',password:'correct horse battery'}});const h={authorization:`Bearer ${l.json().token}`,'idempotency-key':'return-sell-001'};
 const sold=await app.inject({method:'POST',url:'/sales',headers:h,payload:{warehouseId:1,items:[{productId:1,qty:1}]}});assert.equal(sold.statusCode,201);
 const returned=await app.inject({method:'POST',url:`/sales/${sold.json().id}/returns`,headers:{...h,'idempotency-key':'return-key-0001'},payload:{items:[{productId:1,qty:1}]}});assert.equal(returned.statusCode,201);assert.deepEqual(returned.json(),{total_toman:'1000'});
 const stock=(await db.query<{qty:number}>('SELECT qty FROM stock_balances')).rows[0];assert.equal(stock.qty,2);
 const totals=(await db.query<{d:string;c:string}>('SELECT sum(debit)::text d,sum(credit)::text c FROM journal_lines')).rows[0];assert.equal(totals.d,totals.c);
 const again=await app.inject({method:'POST',url:`/sales/${sold.json().id}/returns`,headers:{...h,'idempotency-key':'return-key-0001'},payload:{items:[{productId:1,qty:1}]}});assert.equal(again.statusCode,200);
 await app.close();
});