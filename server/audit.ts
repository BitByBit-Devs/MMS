/** The activity log: who did what, when, with before/after values. Append-only. */
import type { Db } from './db.js';
import type { Ctx } from './http.js';

type R = Record<string, unknown>;
const SKIP = new Set(['updated_at', 'created_at', 'password_hash', 'totp_secret', 'recovery_codes', 'key_hash']);

export function diff(before: R | null | undefined, after: R | null | undefined): R {
  const out: R = {};
  if (!before || !after) return out;
  for (const k of Object.keys(after)) {
    if (SKIP.has(k)) continue;
    const a = before[k] instanceof Date ? (before[k] as Date).toISOString() : before[k];
    const b = after[k] instanceof Date ? (after[k] as Date).toISOString() : after[k];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out[k] = [a ?? null, b ?? null];
  }
  return out;
}

export function snapshot(row: R | null | undefined): R {
  const out: R = {};
  if (!row) return out;
  for (const [k, v] of Object.entries(row)) if (!SKIP.has(k) && v != null && v !== '' && !(Array.isArray(v) && !v.length)) out[k] = v;
  return out;
}

export async function audit(q: Db, ctx: Pick<Ctx, 'user' | 'apiKey' | 'ip'> | null, action: string, entity: string, entityId: string | null, summary: string, changes: R = {}) {
  await q.query(
    `INSERT INTO audit_log (user_id, user_name, via, action, entity, entity_id, summary, changes, ip) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      ctx?.user?.id ?? null,
      ctx?.user?.display_name ?? (ctx?.apiKey ? `API: ${ctx.apiKey.name}` : 'System'),
      ctx?.apiKey ? 'api' : ctx?.user ? 'app' : 'system',
      action,
      entity,
      entityId,
      summary.slice(0, 500),
      JSON.stringify(changes),
      ctx?.ip ?? null,
    ],
  );
}
