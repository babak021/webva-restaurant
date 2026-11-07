import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {fromPglite} from './db.ts';
import {migrate} from '../../database/migrate.ts';
import {createApp} from './app.ts';

test('purchase receipt atomically updates weighted average inventory and payable ledger',async()=>{
 const db=fromPglite(new PGlite()); await migrate(db);
 await db.exec(`INSERT INTO businesses(name) VALUES('T'); INSERT INTO branches(business_id,name) VALUES(1,'B'); INSERT INTO warehouses(branch_id,name) VALUES(1,'W'); INSERT INTO products(sku,name,sale_price_toman) VALUES('A','Item',1000); INSERT INTO stock_balances(warehouse_id,product_id,qty,avg_cost_toman) VALUES(1,1,10,600);`);
 const {app}=await createApp({db,adminPassword:'correct horse battery',licenseMode:'active'});
 const login=await app.inject({method:'POST',url:'/auth/login',payload:{username:'admin',password:'correct horse battery'}});
 const headers={authorization:`Bearer ${login.json().token}`,'idempotency-key':'purchase-0001'};
 const r=await app.inject({method:'POST',url:'/purchases/receive',headers,payload:{warehouseId:1,supplierName:'Supplier A',items:[{productId:1,qty:10,unitCostToman:'800'}]}});
 assert.equal(r.statusCode,201); assert.deepEqual(r.json(),{id:'1',total_toman:'8000'});
 const replay=await app.inject({method:'POST',url:'/purchases/receive',headers,payload:{warehouseId:1,supplierName:'Supplier A',items:[{productId:1,qty:10,unitCostToman:'800'}]}});
 assert.equal(replay.statusCode,200); assert.deepEqual(replay.json(),r.json());
 const duplicate=await app.inject({method:'POST',url:'/purchases/receive',headers:{...headers,'idempotency-key':'purchase-0002'},payload:{warehouseId:1,supplierName:'Supplier A',items:[{productId:1,qty:1,unitCostToman:'1'},{productId:1,qty:1,unitCostToman:'1'}]}});
 assert.equal(duplicate.statusCode,400);
 const stock=(await db.query<{qty:number;avg_cost_toman:string}>('SELECT qty,avg_cost_toman FROM stock_balances WHERE warehouse_id=1 AND product_id=1')).rows[0];
 assert.equal(stock.qty,20); assert.equal(String(stock.avg_cost_toman),'700');
 const sum=(await db.query<{d:string;c:string}>('SELECT sum(debit)::text d,sum(credit)::text c FROM journal_lines')).rows[0]; assert.equal(sum.d,sum.c);
 await app.close();
});
