/**
 * Postgres access. On Vercel + Neon we use Neon's serverless Pool (WebSockets, real transactions);
 * anywhere else, node-postgres.
 */
import type { Pool as PgPool, PoolClient } from 'pg';
import { MIGRATIONS } from './migrations.js';
import { seedDefaults } from './seed.js';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

let pool: PgPool | null = null;

async function makePool(): Promise<PgPool> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  if (/neon\.tech/.test(url)) {
    const neon = await import('@neondatabase/serverless');
    if (typeof WebSocket === 'undefined') {
      // Older Node: no global WebSocket
      const ws = (await import(/* @vite-ignore */ WS)) as { default: unknown };
      neon.neonConfig.webSocketConstructor = ws.default as never;
    }
    return new neon.Pool({ connectionString: url, max: 3 }) as unknown as PgPool;
  }
  // (a non-literal import keeps node-postgres out of the browser build used by demo mode)
  const pg = (await import(/* @vite-ignore */ PG)) as typeof import('pg');
  return new pg.default.Pool({ connectionString: url, max: 5 });
}
const PG = 'pg';
const WS = 'ws';

/** Demo mode supplies its own in-browser database (PGlite) with the same query/connect shape. */
export function useDatabase(p: unknown) {
  pool = p as PgPool;
  readyPromise = null;
}

async function getPool() {
  pool ??= await makePool();
  return pool;
}

function wrap(c: { query: PgPool['query'] }): Db {
  return {
    async query<T>(sql: string, params: unknown[] = []) {
      const r = await c.query(sql, params as unknown[]);
      return r.rows as T[];
    },
  };
}

export async function db(): Promise<Db> {
  await ready();
  return wrap(await getPool());
}

/** Runs `fn` inside one database transaction: all of it is saved, or none of it. */
export async function tx<T>(fn: (q: Db) => Promise<T>): Promise<T> {
  await ready();
  const client: PoolClient = await (await getPool()).connect();
  try {
    await client.query('BEGIN');
    const out = await fn(wrap(client));
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

let readyPromise: Promise<void> | null = null;
/** Makes sure the tables exist and are up to date (once per server start). */
export function ready(): Promise<void> {
  readyPromise ??= migrate().catch((e) => {
    readyPromise = null;
    throw e;
  });
  return readyPromise;
}

async function migrate() {
  const client = await (await getPool()).connect();
  try {
    // one server at a time
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(`CREATE TABLE IF NOT EXISTS mms_migrations (id int PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query('SELECT id FROM mms_migrations')).rows.map((r: { id: number }) => r.id));
    for (const m of MIGRATIONS) {
      if (done.has(m.id)) continue;
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO mms_migrations (id, name) VALUES ($1, $2)', [m.id, m.name]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${m.id} (${m.name}) failed: ${(e as Error).message}`);
      }
    }
    await seedDefaults(wrap(client));
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}

/** For tests and scripts. */
export async function closeDb() {
  await pool?.end();
  pool = null;
  readyPromise = null;
}
