import type { PGlite } from '@electric-sql/pglite';
import type { Pool, PoolClient } from 'pg';

export type Q = {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec(sql: string): Promise<unknown>;
};
export type Db = Q & { tx<T>(fn: (q: Q) => Promise<T>): Promise<T> };

type PgLike = { query(s: string, p?: unknown[]): Promise<{ rows: any[] }>; exec(s: string): Promise<unknown> };
const wrapLite = (c: PgLike): Q => ({ query: ((s: string, p?: unknown[]) => c.query(s, p)) as Q['query'], exec: s => c.exec(s) });

export function fromPglite(pg: PGlite): Db {
  return { ...wrapLite(pg as unknown as PgLike), tx: fn => pg.transaction(t => fn(wrapLite(t as unknown as PgLike))) };
}

const wrapPg = (c: Pool | PoolClient): Q => ({
  query: ((s: string, p?: unknown[]) => c.query(s, p as any[])) as Q['query'],
  exec: s => c.query(s),
});
export function fromPool(pool: Pool): Db {
  return {
    ...wrapPg(pool),
    async tx(fn) {
      const c = await pool.connect();
      try { await c.query('BEGIN'); const r = await fn(wrapPg(c)); await c.query('COMMIT'); return r; }
      catch (e) { await c.query('ROLLBACK'); throw e; }
      finally { c.release(); }
    },
  };
}
