import Fastify, { type FastifyInstance } from 'fastify';
import type { Db } from './db.ts';
import { hashPassword, verifyPassword, newToken, sha256 } from './auth.ts';
import { HttpError } from './errors.ts';

export async function createApp(opts: { db: Db; adminPassword: string; licenseMode?: 'active' | 'read_only' | 'unlicensed' }) {
  const { db } = opts;
  if (opts.adminPassword.length < 12) throw new Error('admin password must be at least 12 characters');
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });
  await db.query("INSERT INTO users(username,password_hash) VALUES ('admin',$1) ON CONFLICT(username) DO NOTHING", [await hashPassword(opts.adminPassword)]);
  await db.query("INSERT INTO user_roles(user_id,role_id) SELECT u.id,r.id FROM users u CROSS JOIN roles r WHERE u.username='admin' AND r.name='admin' ON CONFLICT DO NOTHING");
  const sessions = new Map<string, string>();

  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof HttpError) return reply.code(error.status).send({ error: error.message });
    if (typeof error === 'object' && error !== null && 'validation' in error && error.validation) return reply.code(400).send({ error: 'validation' });
    if (error instanceof Error) return reply.code(500).send({ error: 'internal' });
    return reply.code(500).send({ error: 'internal' });
  });

  app.post('/journals',async(req,reply)=>{
    const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');const userId=bearer&&sessions.get(sha256(bearer[1]));if(!userId)return reply.code(401).send({error:'unauthorized'});if((opts.licenseMode??'unlicensed')!=='active')return reply.code(423).send({error:'license_read_only'});
    const body=req.body as {description?:unknown;lines?:unknown};const key=req.headers['idempotency-key'];
    if(typeof key!=='string'||key.length<8||key.length>100||typeof body?.description!=='string'||!body.description.trim()||body.description.length>300||!Array.isArray(body.lines)||body.lines.length<2||body.lines.length>100)return reply.code(400).send({error:'invalid_input'});
    const description=(body.description as string).trim();
    const lines=body.lines as {accountCode?:unknown;debitToman?:unknown;creditToman?:unknown}[];
    if(lines.some(x=>Object.keys(x).some(k=>!['accountCode','debitToman','creditToman'].includes(k))||typeof x.accountCode!=='string'||!/^\d{1,6}$/.test(x.accountCode)||typeof x.debitToman!=='string'||typeof x.creditToman!=='string'||!/^\d+$/.test(x.debitToman)||!/^\d+$/.test(x.creditToman)||x.debitToman.length>18||x.creditToman.length>18||((x.debitToman==='0')===(x.creditToman==='0'))))return reply.code(400).send({error:'invalid_journal_line'});
    const debit=lines.reduce((n,x)=>n+BigInt(x.debitToman as string),0n),credit=lines.reduce((n,x)=>n+BigInt(x.creditToman as string),0n);if(debit!==credit||debit>9223372036854775807n)return reply.code(400).send({error:'journal_unbalanced'});
    try{const result=await db.tx(async q=>{const claimed=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);if(!claimed.rows.length){const c=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];if(!c||c.response.id===undefined)throw new HttpError(409,'request_in_progress');return {response:c.response,replay:true};}
      for(const x of lines){const a=await q.query('SELECT 1 FROM accounts WHERE code=$1',[x.accountCode]);if(!a.rows.length)throw new HttpError(400,'account_not_found');}
      const entry=(await q.query<{id:string}>("INSERT INTO journal_entries(description,ref_type) VALUES($1,'manual') RETURNING id",[description])).rows[0];for(const x of lines)await q.query('INSERT INTO journal_lines(entry_id,account_code,debit,credit) VALUES($1,$2,$3,$4)',[entry.id,x.accountCode,x.debitToman,x.creditToman]);
      const response={id:String(entry.id)};await q.query('UPDATE idempotency_keys SET response=$2::jsonb WHERE key=$1',[key,JSON.stringify(response)]);await q.query("INSERT INTO audit_logs(user_id,action,entity,entity_id,data) VALUES($1,'journal_create','journal_entry',$2,$3::jsonb)",[userId,entry.id,JSON.stringify(response)]);return {response,replay:false};});return reply.code(result.replay?200:201).send(result.response);
    }catch(e){if(e instanceof HttpError)return reply.code(e.status).send({error:e.message});throw e;}
  });
  app.get('/reports/income-statement',async(req,reply)=>{const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');if(!bearer||!sessions.has(sha256(bearer[1])))return reply.code(401).send({error:'unauthorized'});const q=req.query as{from?:string;to?:string};if((q.from&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(q.from))||(q.to&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(q.to)))return reply.code(400).send({error:'invalid_date'});const rows=(await db.query<{code:string;debit:string;credit:string}>('SELECT l.account_code code,COALESCE(sum(l.debit),0)::text debit,COALESCE(sum(l.credit),0)::text credit FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_code IN (\'4101\',\'4102\',\'5101\',\'6101\',\'6102\',\'6103\') AND ($1::date IS NULL OR e.at >= $1::date) AND ($2::date IS NULL OR e.at < $2::date + interval \'1 day\') GROUP BY l.account_code',[q.from??null,q.to??null])).rows;const v=(code:string)=>rows.find(x=>x.code===code);const netSales=BigInt(v('4101')?.credit??'0')-BigInt(v('4101')?.debit??'0')-BigInt(v('4102')?.debit??'0')+BigInt(v('4102')?.credit??'0');const cogs=['5101'].reduce((n,c)=>n+BigInt(v(c)?.debit??'0')-BigInt(v(c)?.credit??'0'),0n);const expenses=['6101','6102','6103'].reduce((n,c)=>n+BigInt(v(c)?.debit??'0')-BigInt(v(c)?.credit??'0'),0n);return{net_sales_toman:String(netSales),cogs_toman:String(cogs),gross_profit_toman:String(netSales-cogs),operating_expenses_toman:String(expenses),net_profit_toman:String(netSales-cogs-expenses)};});
  app.get('/reports/trial-balance', async (req, reply) => {
    const bearer=/^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const userId=bearer && sessions.get(sha256(bearer[1]));
    if(!userId) return reply.code(401).send({error:'unauthorized'});
    const query=req.query as {from?:string;to?:string};
    if((query.from&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(query.from))||(query.to&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(query.to))) return reply.code(400).send({error:'invalid_date'});
    const rows=(await db.query<{code:string;name:string;debit_toman:string;credit_toman:string}>('SELECT a.code,a.name,COALESCE(sum(l.debit),0)::text debit_toman,COALESCE(sum(l.credit),0)::text credit_toman FROM accounts a LEFT JOIN journal_lines l ON l.account_code=a.code LEFT JOIN journal_entries e ON e.id=l.entry_id AND ($1::date IS NULL OR e.at >= $1::date) AND ($2::date IS NULL OR e.at < $2::date + interval \'1 day\') GROUP BY a.code,a.name ORDER BY a.code',[query.from??null,query.to??null])).rows;
    const debit=rows.reduce((n,r)=>n+BigInt(r.debit_toman),0n),credit=rows.reduce((n,r)=>n+BigInt(r.credit_toman),0n);
    return {accounts:rows,totals:{debit_toman:String(debit),credit_toman:String(credit),balanced:debit===credit}};
  });
  app.get('/health', async () => ({ ok: true, license: opts.licenseMode ?? 'unlicensed' }));
  app.get('/products',async(req,reply)=>{const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');if(!bearer||!sessions.has(sha256(bearer[1])))return reply.code(401).send({error:'unauthorized'});const q=req.query as{q?:string};if(q.q!==undefined&&(typeof q.q!=='string'||q.q.length>100))return reply.code(400).send({error:'invalid_query'});const term=q.q?.trim()??'';const rows=(await db.query<{id:string;sku:string;barcode:string|null;name:string;sale_price_toman:string;description:string}>('SELECT id,sku,barcode,name,sale_price_toman::text,description FROM products WHERE ($1=\'\' OR name ILIKE \'%\'||$1||\'%\' OR sku ILIKE \'%\'||$1||\'%\' OR barcode=$1) ORDER BY name LIMIT 200',[term])).rows;return{items:rows};});
  app.post('/products',async(req,reply)=>{const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');const userId=bearer&&sessions.get(sha256(bearer[1]));if(!userId)return reply.code(401).send({error:'unauthorized'});if((opts.licenseMode??'unlicensed')!=='active')return reply.code(423).send({error:'license_read_only'});const b=req.body as{sku?:unknown;barcode?:unknown;name?:unknown;salePriceToman?:unknown;description?:unknown};const key=req.headers['idempotency-key'];const name=typeof b?.name==='string'?b.name.trim():'';if(typeof key!=='string'||key.length<8||typeof b?.sku!=='string'||! /^[A-Za-z0-9._-]{1,64}$/.test(b.sku)||!name||name.length>200||(b.barcode!==undefined&&(typeof b.barcode!=='string'||!/^\d{8,14}$/.test(b.barcode)))||typeof b.salePriceToman!=='string'||! /^(0|[1-9][0-9]*)$/.test(b.salePriceToman)||b.salePriceToman.length>18||(b.description!==undefined&&(typeof b.description!=='string'||b.description.length>2000)))return reply.code(400).send({error:'invalid_input'});try{const result=await db.tx(async q=>{const c=await q.query("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);if(!c.rows.length){const x=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];if(x?.response.id)return{response:x.response,replay:true};throw new HttpError(409,'request_in_progress');}const row=(await q.query<{id:string}>('INSERT INTO products(sku,barcode,name,sale_price_toman,description) VALUES($1,$2,$3,$4,$5) RETURNING id',[b.sku,b.barcode??null,name,b.salePriceToman,b.description??''])).rows[0];const response={id:String(row.id)};await q.query('UPDATE idempotency_keys SET response=$2::jsonb WHERE key=$1',[key,JSON.stringify(response)]);await q.query("INSERT INTO audit_logs(user_id,action,entity,entity_id,data) VALUES($1,'product_create','product',$2,$3::jsonb)",[userId,row.id,JSON.stringify(response)]);return{response,replay:false};});return reply.code(result.replay?200:201).send(result.response);}catch(e){if((e as{code?:string}).code==='23505')return reply.code(409).send({error:'duplicate_sku_or_barcode'});throw e;}});
  app.post('/stocktakes',async(req,reply)=>{
    const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');const userId=bearer&&sessions.get(sha256(bearer[1]));if(!userId)return reply.code(401).send({error:'unauthorized'});if((opts.licenseMode??'unlicensed')!=='active')return reply.code(423).send({error:'license_read_only'});const body=req.body as{warehouseId?:unknown};const key=req.headers['idempotency-key'];if(!Number.isSafeInteger(body?.warehouseId)||(body.warehouseId as number)<1||typeof key!=='string'||key.length<8)return reply.code(400).send({error:'invalid_input'});
    const result=await db.tx(async q=>{const c=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);if(!c.rows.length){const cached=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];if(cached?.response.id)return{response:cached.response,replay:true};throw new HttpError(409,'request_in_progress');}const t=(await q.query<{id:string}>('INSERT INTO stocktakes(warehouse_id,user_id) VALUES($1,$2) RETURNING id',[body.warehouseId,userId])).rows[0];await q.query('INSERT INTO stocktake_lines(stocktake_id,product_id,system_qty,unit_cost_toman) SELECT $1,product_id,qty,avg_cost_toman FROM stock_balances WHERE warehouse_id=$2',[t.id,body.warehouseId]);const response={id:String(t.id)};await q.query('UPDATE idempotency_keys SET response=$2::jsonb WHERE key=$1',[key,JSON.stringify(response)]);return{response,replay:false};});return reply.code(result.replay?200:201).send(result.response);
  });
  app.post('/stocktakes/:id/count',async(req,reply)=>{const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');const userId=bearer&&sessions.get(sha256(bearer[1]));if(!userId)return reply.code(401).send({error:'unauthorized'});if((opts.licenseMode??'unlicensed')!=='active')return reply.code(423).send({error:'license_read_only'});const{id}=req.params as{id:string};const b=req.body as{productId?:unknown;countedQty?:unknown};const key=req.headers['idempotency-key'];if(!/^\d+$/.test(id)||!Number.isSafeInteger(b?.productId)||!Number.isSafeInteger(b?.countedQty)||(b.countedQty as number)<0||typeof key!=='string'||key.length<8)return reply.code(400).send({error:'invalid_input'});const r=await db.tx(async q=>{const c=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);if(!c.rows.length){const x=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];if(x?.response.ok)return{replay:true};throw new HttpError(409,'request_in_progress');}const updated=await q.query("UPDATE stocktake_lines l SET counted_qty=$3 FROM stocktakes s WHERE l.stocktake_id=s.id AND s.id=$1 AND s.status='open' AND l.product_id=$2 RETURNING l.product_id",[id,b.productId,b.countedQty]);if(!updated.rows.length)throw new HttpError(404,'open_stocktake_line_not_found');await q.query('UPDATE idempotency_keys SET response=\'{\"ok\":true}\'::jsonb WHERE key=$1',[key]);return{replay:false};});return reply.code(r.replay?200:200).send({ok:true});});
  app.post('/stocktakes/:id/close',async(req,reply)=>{const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');const userId=bearer&&sessions.get(sha256(bearer[1]));if(!userId)return reply.code(401).send({error:'unauthorized'});if((opts.licenseMode??'unlicensed')!=='active')return reply.code(423).send({error:'license_read_only'});const{id}=req.params as{id:string};const key=req.headers['idempotency-key'];if(!/^\d+$/.test(id)||typeof key!=='string'||key.length<8)return reply.code(400).send({error:'invalid_input'});const r=await db.tx(async q=>{const c=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);if(!c.rows.length){const x=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];if(x?.response.ok)return{replay:true};throw new HttpError(409,'request_in_progress');}const st=(await q.query<{warehouse_id:string;status:string}>('SELECT warehouse_id,status FROM stocktakes WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!st||st.status!=='open')throw new HttpError(404,'open_stocktake_not_found');const lines=(await q.query<{product_id:string;system_qty:string;counted_qty:string|null;unit_cost_toman:string}>('SELECT product_id,system_qty,counted_qty,unit_cost_toman FROM stocktake_lines WHERE stocktake_id=$1',[id])).rows;if(lines.some(x=>x.counted_qty===null))throw new HttpError(409,'counts_incomplete');let shortage=0n,surplus=0n;for(const x of lines){const diff=BigInt(x.counted_qty!)-BigInt(x.system_qty);if(diff<0)shortage+=-diff*BigInt(x.unit_cost_toman);else surplus+=diff*BigInt(x.unit_cost_toman);await q.query('UPDATE stock_balances SET qty=$3 WHERE warehouse_id=$1 AND product_id=$2',[st.warehouse_id,x.product_id,x.counted_qty]);await q.query('INSERT INTO stock_movements(warehouse_id,product_id,qty,unit_cost_toman,ref_type,ref_id) VALUES($1,$2,$3,$4,\'stocktake\',$5)',[st.warehouse_id,x.product_id,String(BigInt(x.counted_qty!)-BigInt(x.system_qty)),x.unit_cost_toman,id]);}if(shortage||surplus){const entry=(await q.query<{id:string}>("INSERT INTO journal_entries(description,ref_type,ref_id) VALUES('تعدیل انبارگردانی','stocktake',$1) RETURNING id",[id])).rows[0];if(shortage)await q.query('INSERT INTO journal_lines(entry_id,account_code,debit,credit) VALUES($1,\'5101\',$2,0),($1,\'1104\',0,$2)',[entry.id,String(shortage)]);if(surplus)await q.query('INSERT INTO journal_lines(entry_id,account_code,debit,credit) VALUES($1,\'1104\',$2,0),($1,\'4101\',0,$2)',[entry.id,String(surplus)]);}await q.query("UPDATE stocktakes SET status='closed',closed_at=now() WHERE id=$1",[id]);await q.query('UPDATE idempotency_keys SET response=\'{\"ok\":true}\'::jsonb WHERE key=$1',[key]);await q.query("INSERT INTO audit_logs(user_id,action,entity,entity_id,data) VALUES($1,'stocktake_close','stocktake',$2,'{}'::jsonb)",[userId,id]);return{replay:false};});return reply.code(200).send({ok:true});});
  app.post('/stock/transfers',async(req,reply)=>{
    const bearer=/^Bearer (.+)$/.exec(req.headers.authorization??'');const userId=bearer&&sessions.get(sha256(bearer[1]));if(!userId)return reply.code(401).send({error:'unauthorized'});if((opts.licenseMode??'unlicensed')!=='active')return reply.code(423).send({error:'license_read_only'});
    const body=req.body as {fromWarehouseId?:unknown;toWarehouseId?:unknown;items?:unknown};const key=req.headers['idempotency-key'];if(!Number.isSafeInteger(body?.fromWarehouseId)||(body.fromWarehouseId as number)<1||!Number.isSafeInteger(body?.toWarehouseId)||(body.toWarehouseId as number)<1||body.fromWarehouseId===body.toWarehouseId||typeof key!=='string'||key.length<8||key.length>100||!Array.isArray(body.items)||!body.items.length||body.items.length>200)return reply.code(400).send({error:'invalid_input'});
    const items=body.items as {productId?:unknown;qty?:unknown}[];if(items.some(i=>Object.keys(i).some(k=>k!=='productId'&&k!=='qty')||!Number.isSafeInteger(i.productId)||(i.productId as number)<1||!Number.isSafeInteger(i.qty)||(i.qty as number)<1||(i.qty as number)>1_000_000)||new Set(items.map(i=>i.productId)).size!==items.length)return reply.code(400).send({error:'invalid_items'});
    try{const result=await db.tx(async q=>{const c=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);if(!c.rows.length){const x=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];if(!x||x.response.id===undefined)throw new HttpError(409,'request_in_progress');return{response:x.response,replay:true};}
      const transfer=(await q.query<{id:string}>('INSERT INTO stock_transfers(from_warehouse_id,to_warehouse_id,user_id) VALUES($1,$2,$3) RETURNING id',[body.fromWarehouseId,body.toWarehouseId,userId])).rows[0];
      for(const item of items){const src=(await q.query<{avg_cost_toman:string}>('UPDATE stock_balances SET qty=qty-$3 WHERE warehouse_id=$1 AND product_id=$2 RETURNING avg_cost_toman',[body.fromWarehouseId,item.productId,item.qty])).rows[0];if(!src)throw new HttpError(409,'insufficient_stock');const dest=(await q.query<{qty:string;avg_cost_toman:string}>('SELECT qty,avg_cost_toman FROM stock_balances WHERE warehouse_id=$1 AND product_id=$2 FOR UPDATE',[body.toWarehouseId,item.productId])).rows[0];if(dest){const nq=BigInt(dest.qty)+BigInt(item.qty as number);const avg=(BigInt(dest.qty)*BigInt(dest.avg_cost_toman)+BigInt(item.qty as number)*BigInt(src.avg_cost_toman))/nq;await q.query('UPDATE stock_balances SET qty=$3,avg_cost_toman=$4 WHERE warehouse_id=$1 AND product_id=$2',[body.toWarehouseId,item.productId,String(nq),String(avg)]);}else await q.query('INSERT INTO stock_balances(warehouse_id,product_id,qty,avg_cost_toman) VALUES($1,$2,$3,$4)',[body.toWarehouseId,item.productId,item.qty,src.avg_cost_toman]);
        await q.query('INSERT INTO stock_transfer_items(transfer_id,product_id,qty,unit_cost_toman) VALUES($1,$2,$3,$4)',[transfer.id,item.productId,item.qty,src.avg_cost_toman]);for(const wid of [body.fromWarehouseId,body.toWarehouseId])await q.query("INSERT INTO stock_movements(warehouse_id,product_id,qty,unit_cost_toman,ref_type,ref_id) VALUES($1,$2,$3,$4,'transfer',$5)",[wid,item.productId,wid===body.fromWarehouseId?-(item.qty as number):item.qty,src.avg_cost_toman,transfer.id]);}
      const response={id:String(transfer.id)};await q.query('UPDATE idempotency_keys SET response=$2::jsonb WHERE key=$1',[key,JSON.stringify(response)]);await q.query("INSERT INTO audit_logs(user_id,action,entity,entity_id,data) VALUES($1,'stock_transfer','stock_transfer',$2,$3::jsonb)",[userId,transfer.id,JSON.stringify(response)]);return{response,replay:false};});return reply.code(result.replay?200:201).send(result.response);
    }catch(e){if(e instanceof HttpError)return reply.code(e.status).send({error:e.message});if((e as{code?:string}).code==='23514')return reply.code(409).send({error:'insufficient_stock'});throw e;}
  });
  app.post('/purchases/receive', async (req, reply) => {
    const bearer=/^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const userId=bearer && sessions.get(sha256(bearer[1]));
    if (!userId) return reply.code(401).send({error:'unauthorized'});
    if ((opts.licenseMode ?? 'unlicensed') !== 'active') return reply.code(423).send({error:'license_read_only'});
    const body=req.body as {warehouseId?:unknown;supplierName?:unknown;items?:unknown};
    const key=req.headers['idempotency-key'];
    if (!Number.isSafeInteger(body?.warehouseId) || (body.warehouseId as number)<1 || typeof body.supplierName!=='string' || !body.supplierName.trim() || body.supplierName.length>200 || typeof key!=='string' || key.length<8 || key.length>100 || !Array.isArray(body.items) || !body.items.length || body.items.length>200) return reply.code(400).send({error:'invalid_input'});
    const items=body.items as {productId?:unknown;qty?:unknown;unitCostToman?:unknown}[];
    if (items.some(i=>Object.keys(i).some(k=>!['productId','qty','unitCostToman'].includes(k)) || !Number.isSafeInteger(i.productId) || (i.productId as number)<1 || !Number.isSafeInteger(i.qty) || (i.qty as number)<1 || (i.qty as number)>1_000_000 || typeof i.unitCostToman!=='string' || !/^(0|[1-9][0-9]*)$/.test(i.unitCostToman) || i.unitCostToman.length>18)) return reply.code(400).send({error:'invalid_input'});
    if(new Set(items.map(i=>i.productId)).size!==items.length) return reply.code(400).send({error:'duplicate_product_lines'});
    const supplierName=(body.supplierName as string).trim();
    try {
      const result=await db.tx(async q=>{
        const claimed=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);
        if (!claimed.rows.length) {
          const cached=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];
          if (!cached || cached.response.id===undefined) throw new HttpError(409,'request_in_progress');
          return {response:cached.response,replay:true};
        }
        const supplier=(await q.query<{id:string}>("INSERT INTO suppliers(name) VALUES($1) ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id",[supplierName])).rows[0];
        let total=0n; let lineItems:{productId:unknown;qty:unknown;cost:bigint}[]=[];
        for(const item of items) {
          const cost=BigInt(item.unitCostToman as string), qty=BigInt(item.qty as number);
          if(cost*qty>9223372036854775807n) throw new HttpError(400,'amount_overflow');
          const updated=await q.query<{id:string}>('UPDATE stock_balances SET qty=qty+$3,avg_cost_toman=((qty*avg_cost_toman)+($3::bigint*$4::bigint))/(qty+$3) WHERE warehouse_id=$1 AND product_id=$2 RETURNING product_id AS id',[body.warehouseId,item.productId,item.qty,String(cost)]);
          if(!updated.rows[0]) {
            const product=(await q.query<{id:string}>('SELECT id FROM products WHERE id=$1',[item.productId])).rows[0];
            if(!product) throw new HttpError(404,'product_not_found');
            await q.query('INSERT INTO stock_balances(warehouse_id,product_id,qty,avg_cost_toman) VALUES($1,$2,$3,$4)',[body.warehouseId,item.productId,item.qty,String(cost)]);
          }
          total+=cost*qty; lineItems.push({productId:item.productId,qty:item.qty,cost});
        }
        if(total>9223372036854775807n) throw new HttpError(400,'amount_overflow');
        const entry=(await q.query<{id:string}>("INSERT INTO journal_entries(description,ref_type) VALUES($1,'purchase') RETURNING id",[`خرید ${supplierName}`])).rows[0];
        const purchase=(await q.query<{id:string}>("INSERT INTO purchases(supplier_id,warehouse_id,user_id,total_toman,journal_entry_id) VALUES($1,$2,$3,$4,$5) RETURNING id",[supplier.id,body.warehouseId,userId,String(total),entry.id])).rows[0];
        for(const item of lineItems) await q.query('INSERT INTO purchase_items(purchase_id,product_id,qty,unit_cost_toman) VALUES($1,$2,$3,$4)',[purchase.id,item.productId,item.qty,String(item.cost)]);
        await q.query('INSERT INTO journal_lines(entry_id,account_code,debit,credit) VALUES($1,\'1104\',$2,0),($1,\'2101\',0,$2)',[entry.id,String(total)]);
        for(const item of items) await q.query("INSERT INTO stock_movements(warehouse_id,product_id,qty,unit_cost_toman,ref_type,ref_id) VALUES($1,$2,$3,$4,'purchase',$5)",[body.warehouseId,item.productId,item.qty,item.unitCostToman,purchase.id]);
        const response={id:String(purchase.id),total_toman:String(total)};
        await q.query('UPDATE idempotency_keys SET response=$2::jsonb WHERE key=$1',[key,JSON.stringify(response)]);
        await q.query("INSERT INTO audit_logs(user_id,action,entity,entity_id,data) VALUES($1,'purchase_receive','purchase',$2,$3::jsonb)",[userId,purchase.id,JSON.stringify(response)]);
        return {response,replay:false};
      });
      return reply.code(result.replay?200:201).send(result.response);
    } catch(e) {
      if(e instanceof HttpError) return reply.code(e.status).send({error:e.message});
      if((e as {code?:string}).code==='23503') return reply.code(404).send({error:'record_not_found'});
      throw e;
    }
  });

  app.post('/auth/login', async (req, reply) => {
    const body = req.body as { username?: unknown; password?: unknown };
    if (typeof body?.username !== 'string' || typeof body?.password !== 'string' || body.password.length > 200) return reply.code(400).send({ error: 'invalid_input' });
    const row = (await db.query<{ id:string; password_hash:string; failed_logins:number; locked_until:Date|null; is_active:boolean }>('SELECT id,password_hash,failed_logins,locked_until,is_active FROM users WHERE username=$1',[body.username])).rows[0];
    if (!row || !row.is_active || (row.locked_until && new Date(row.locked_until) > new Date()) || !(await verifyPassword(body.password,row.password_hash))) {
      if (row) await db.query('UPDATE users SET failed_logins=failed_logins+1,locked_until=CASE WHEN failed_logins+1>=5 THEN now()+interval \'15 minutes\' ELSE locked_until END WHERE id=$1',[row.id]);
      const refreshed=row && (await db.query<{locked_until:Date|null}>('SELECT locked_until FROM users WHERE id=$1',[row.id])).rows[0];
      const locked=Boolean(refreshed?.locked_until && new Date(refreshed.locked_until)>new Date());
      return reply.code(locked?423:401).send({error:'invalid_credentials'});
    }
    await db.query('UPDATE users SET failed_logins=0,locked_until=NULL WHERE id=$1',[row.id]);
    const token=newToken(); sessions.set(sha256(token),row.id);
    return {token};
  });

  app.post('/sales/:saleId/returns', async (req, reply) => {
    const bearer=/^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const userId=bearer && sessions.get(sha256(bearer[1]));
    if(!userId) return reply.code(401).send({error:'unauthorized'});
    if((opts.licenseMode ?? 'unlicensed')!=='active') return reply.code(423).send({error:'license_read_only'});
    const {saleId}=req.params as {saleId:string};
    if(!/^\d+$/.test(saleId)) return reply.code(400).send({error:'invalid_sale_id'});
    const key=req.headers['idempotency-key']; const body=req.body as {items?:unknown};
    if(typeof key!=='string'||key.length<8||key.length>100||!Array.isArray(body?.items)||!body.items.length||body.items.length>200) return reply.code(400).send({error:'invalid_input'});
    const items=body.items as {productId?:unknown;qty?:unknown}[];
    if(items.some(i=>Object.keys(i).some(k=>k!=='productId'&&k!=='qty')||!Number.isSafeInteger(i.productId)||(i.productId as number)<1||!Number.isSafeInteger(i.qty)||(i.qty as number)<1)||new Set(items.map(i=>i.productId)).size!==items.length) return reply.code(400).send({error:'invalid_input'});
    try {
      const result=await db.tx(async q=>{
        const claimed=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);
        if(!claimed.rows.length){const cached=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];if(!cached||cached.response.total_toman===undefined)throw new HttpError(409,'request_in_progress');return {response:cached.response,replay:true};}
        const sale=(await q.query<{id:string;warehouse_id:string}>('SELECT id,warehouse_id FROM sales WHERE id=$1 FOR UPDATE',[saleId])).rows[0];if(!sale)throw new HttpError(404,'sale_not_found');
        let total=0n,cogs=0n;const lines:{productId:unknown;qty:unknown;price:bigint;cost:bigint}[]=[];
        for(const item of items){
          const sold=(await q.query<{qty:string;unit_price_toman:string;unit_cost_toman:string}>('SELECT qty,unit_price_toman,unit_cost_toman FROM sales_items WHERE sale_id=$1 AND product_id=$2',[saleId,item.productId])).rows[0];if(!sold)throw new HttpError(404,'sale_item_not_found');
          const refunded=(await q.query<{qty:string}>('SELECT COALESCE(sum(qty),0)::text qty FROM sales_return_items WHERE sale_id=$1 AND product_id=$2',[saleId,item.productId])).rows[0];
          const qty=BigInt(item.qty as number);if(qty>BigInt(sold.qty)-BigInt(refunded.qty))throw new HttpError(409,'return_exceeds_sold_quantity');
          const price=BigInt(sold.unit_price_toman),cost=BigInt(sold.unit_cost_toman);total+=qty*price;cogs+=qty*cost;lines.push({productId:item.productId,qty:item.qty,price,cost});
        }
        const journal=(await q.query<{id:string}>("INSERT INTO journal_entries(description,ref_type,ref_id) VALUES($1,'sales_return',$2) RETURNING id",[`مرجوعی فروش ${saleId}`,saleId])).rows[0];
        const returned=(await q.query<{id:string}>("INSERT INTO sales_returns(sale_id,user_id,total_toman,journal_entry_id) VALUES($1,$2,$3,$4) RETURNING id",[saleId,userId,String(total),journal.id])).rows[0];
        for(const item of lines){
          await q.query('INSERT INTO sales_return_items(return_id,sale_id,product_id,qty,unit_price_toman,unit_cost_toman) VALUES($1,$2,$3,$4,$5,$6)',[returned.id,saleId,item.productId,item.qty,String(item.price),String(item.cost)]);
          await q.query('UPDATE stock_balances SET qty=qty+$3 WHERE warehouse_id=$1 AND product_id=$2',[sale.warehouse_id,item.productId,item.qty]);
          await q.query("INSERT INTO stock_movements(warehouse_id,product_id,qty,unit_cost_toman,ref_type,ref_id) VALUES($1,$2,$3,$4,'sales_return',$5)",[sale.warehouse_id,item.productId,item.qty,String(item.cost),returned.id]);
        }
        const journalLines:[string,bigint,bigint][]=[['4101',total,0n],['1101',0n,total],['1104',cogs,0n],['5101',0n,cogs]];
        for(const [account,debit,credit] of journalLines)if(debit||credit)await q.query('INSERT INTO journal_lines(entry_id,account_code,debit,credit) VALUES($1,$2,$3,$4)',[journal.id,account,String(debit),String(credit)]);
        const response={total_toman:String(total)};await q.query('UPDATE idempotency_keys SET response=$2::jsonb WHERE key=$1',[key,JSON.stringify(response)]);
        await q.query("INSERT INTO audit_logs(user_id,action,entity,entity_id,data) VALUES($1,'sales_return','sales_return',$2,$3::jsonb)",[userId,returned.id,JSON.stringify(response)]);
        return {response,replay:false};
      });return reply.code(result.replay?200:201).send(result.response);
    }catch(e){if(e instanceof HttpError)return reply.code(e.status).send({error:e.message});throw e;}
  });

  app.post('/sales', async (req, reply) => {
    const bearer=/^Bearer (.+)$/.exec(req.headers.authorization ?? '');
    const userId=bearer && sessions.get(sha256(bearer[1]));
    if (!userId) return reply.code(401).send({error:'unauthorized'});
    if ((opts.licenseMode ?? 'unlicensed') !== 'active') return reply.code(423).send({error:'license_read_only'});
    const body=req.body as {warehouseId?:unknown;items?:unknown};
    if (!Number.isSafeInteger(body?.warehouseId) || (body.warehouseId as number)<1 || !Array.isArray(body.items) || !body.items.length || body.items.length>200) return reply.code(400).send({error:'invalid_input'});
    const key=req.headers['idempotency-key'];
    if (typeof key!=='string' || key.length<8 || key.length>100) return reply.code(400).send({error:'idempotency_key_required'});
    const items=body.items as {productId?:unknown;qty?:unknown;[k:string]:unknown}[];
    if (items.some(i=>Object.keys(i).some(k=>k!=='productId'&&k!=='qty') || !Number.isSafeInteger(i.productId) || (i.productId as number)<1 || !Number.isSafeInteger(i.qty) || (i.qty as number)<1 || (i.qty as number)>1_000_000)) return reply.code(400).send({error:'invalid_input'});
    try {
      const result=await db.tx(async q=>{
        const claimed=await q.query<{key:string}>("INSERT INTO idempotency_keys(key,response) VALUES($1,'{}'::jsonb) ON CONFLICT DO NOTHING RETURNING key",[key]);
        if (!claimed.rows.length) {
          const cached=(await q.query<{response:Record<string,string>}>('SELECT response FROM idempotency_keys WHERE key=$1',[key])).rows[0];
          if (!cached || cached.response.id === undefined) throw new HttpError(409,'request_in_progress');
          return {response:cached.response,replay:true};
        }
        const sale=(await q.query<{id:string}>('INSERT INTO sales(warehouse_id,user_id) VALUES($1,$2) RETURNING id',[body.warehouseId,userId])).rows[0];
        let total=0n,cogs=0n;
        for (const item of items) {
          const r=await q.query<{sale_price_toman:string;avg_cost_toman:string}>('UPDATE stock_balances s SET qty=s.qty-$3 FROM products p WHERE s.warehouse_id=$1 AND s.product_id=$2 AND p.id=s.product_id RETURNING p.sale_price_toman,s.avg_cost_toman',[body.warehouseId,item.productId,item.qty]);
          if (!r.rows[0]) throw new HttpError(409,'insufficient_stock_or_missing_product');
          const qty=BigInt(item.qty as number),price=BigInt(r.rows[0].sale_price_toman),cost=BigInt(r.rows[0].avg_cost_toman);
          total+=qty*price;cogs+=qty*cost;
          await q.query('INSERT INTO sales_items(sale_id,product_id,qty,unit_price_toman,unit_cost_toman) VALUES($1,$2,$3,$4,$5)',[sale.id,item.productId,item.qty,String(price),String(cost)]);
          await q.query("INSERT INTO stock_movements(warehouse_id,product_id,qty,unit_cost_toman,ref_type,ref_id) VALUES($1,$2,$3,$4,'sale',$5)",[body.warehouseId,item.productId,-Number(item.qty),String(cost),sale.id]);
        }
        const entry=(await q.query<{id:string}>("INSERT INTO journal_entries(description,ref_type,ref_id) VALUES($1,'sale',$2) RETURNING id",[`فروش ${sale.id}`,sale.id])).rows[0];
        const lines=cogs===0n?[['1101',total,0n],['4101',0n,total]]:[['1101',total,0n],['4101',0n,total],['5101',cogs,0n],['1104',0n,cogs]] as [string,bigint,bigint][];
        for (const [account,debit,credit] of lines) await q.query('INSERT INTO journal_lines(entry_id,account_code,debit,credit) VALUES($1,$2,$3,$4)',[entry.id,account,String(debit),String(credit)]);
        await q.query('UPDATE sales SET total=$2,journal_entry_id=$3 WHERE id=$1',[sale.id,String(total),entry.id]);
        const response={id:String(sale.id),total_toman:String(total)};
        await q.query('UPDATE idempotency_keys SET response=$2::jsonb WHERE key=$1',[key,JSON.stringify(response)]);
        await q.query("INSERT INTO audit_logs(user_id,action,entity,entity_id,data) VALUES($1,'sale_create','sale',$2,$3::jsonb)",[userId,sale.id,JSON.stringify(response)]);
        return {response,replay:false};
      });
      return reply.code(result.replay?200:201).send(result.response);
    } catch(e) {
      if (e instanceof HttpError) return reply.code(e.status).send({error:e.message});
      if ((e as {code?:string}).code==='23514') return reply.code(409).send({error:'insufficient_stock'});
      throw e;
    }
  });
  return {app};
}
