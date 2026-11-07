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

  app.get('/health', async () => ({ ok: true, license: opts.licenseMode ?? 'unlicensed' }));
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
