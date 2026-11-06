import { readdir, readFile } from 'node:fs/promises';
import type { Db } from '../apps/api/db.ts';

const DIR = new URL('./migrations/', import.meta.url);

export async function migrate(db: Db): Promise<string[]> {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map(r => r.name));
  const applied: string[] = [];
  for (const f of (await readdir(DIR)).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = await readFile(new URL(f, DIR), 'utf8');
    await db.tx(async q => { await q.exec(sql); await q.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]); });
    applied.push(f);
  }
  return applied;
}
