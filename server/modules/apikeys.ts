/**
 * Keys that let other apps (Gather and others) use the v1 API.
 * The key is shown once when it's made; only its SHA-256 hash is kept.
 * Each key has scopes (what it may read or change) and a per-minute limit.
 */
import { z } from 'zod';
import { API_SCOPES } from '../../shared/model.js';
import { audit } from '../audit.js';
import { need } from '../auth.js';
import { fail, route, type ApiKeyCtx, type Ctx } from '../http.js';
import { randomToken, sha256 } from '../security.js';

const KEY_PREFIX = 'mms_live_';

export async function loadApiKey(ctx: Ctx): Promise<ApiKeyCtx> {
  const auth = ctx.req.headers.get('authorization') ?? '';
  const key = auth.match(/^Bearer\s+(\S+)$/i)?.[1] ?? ctx.req.headers.get('x-api-key') ?? '';
  if (!key.startsWith(KEY_PREFIX) || key.length > 120) fail(401, 'Send your API key as: Authorization: Bearer mms_live_…');
  const [k] = await ctx.q.query<{ id: string; name: string; scopes: string[]; rate_per_minute: number }>(
    `SELECT id, name, scopes, rate_per_minute FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL`,
    [sha256(key)],
  );
  if (!k) fail(401, 'That API key is not valid or was revoked.');
  const [u] = await ctx.q.query<{ count: number }>(
    `INSERT INTO api_usage (key_id, minute, count) VALUES ($1, date_trunc('minute', now()), 1)
     ON CONFLICT (key_id, minute) DO UPDATE SET count = api_usage.count + 1 RETURNING count`,
    [k.id],
  );
  ctx.out.set('x-ratelimit-limit', String(k.rate_per_minute));
  ctx.out.set('x-ratelimit-remaining', String(Math.max(0, k.rate_per_minute - u.count)));
  if (u.count > k.rate_per_minute) {
    ctx.out.set('retry-after', String(60 - new Date().getUTCSeconds()));
    fail(429, 'Too many requests. Wait a minute and try again.');
  }
  // Record use about once a minute, and keep the usage table small
  if (u.count === 1) {
    await ctx.q.query(`UPDATE api_keys SET last_used_at = now() WHERE id = $1`, [k.id]);
    await ctx.q.query(`DELETE FROM api_usage WHERE minute < now() - interval '2 days'`);
  }
  return { id: k.id, name: k.name, scopes: new Set(k.scopes) };
}

export function needScope(ctx: Ctx, scope: string) {
  if (!ctx.apiKey?.scopes.has(scope)) fail(403, `This key doesn't have the "${scope}" permission.`);
}

route('GET', '/api/admin/api-keys', async (ctx) => {
  need(ctx, 'api.manage');
  return {
    keys: await ctx.q.query(
      `SELECT k.id, k.name, k.prefix, k.scopes, k.rate_per_minute, k.created_at, k.last_used_at, k.revoked_at, u.display_name AS created_by,
         coalesce((SELECT sum(count) FROM api_usage a WHERE a.key_id = k.id AND a.minute > now() - interval '1 day'), 0)::int AS calls_24h
       FROM api_keys k LEFT JOIN users u ON u.id = k.created_by ORDER BY k.revoked_at NULLS FIRST, k.created_at DESC`,
    ),
    scopes: API_SCOPES,
  };
});

route('POST', '/api/admin/api-keys', async (ctx) => {
  need(ctx, 'api.manage');
  const b = await ctx.body(
    z.object({
      name: z.string().trim().min(2).max(80),
      scopes: z.array(z.enum(API_SCOPES.map((s) => s.key) as [string, ...string[]])).min(1),
      rate_per_minute: z.number().int().min(10).max(2000).default(120),
    }),
  );
  const key = KEY_PREFIX + randomToken(30);
  const [r] = await ctx.q.query<{ id: string }>(
    `INSERT INTO api_keys (name, prefix, key_hash, scopes, rate_per_minute, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [b.name, key.slice(0, KEY_PREFIX.length + 6), sha256(key), b.scopes, b.rate_per_minute, ctx.user!.id],
  );
  await audit(ctx.q, ctx, 'create', 'api_keys', r.id, `Created API key "${b.name}"`, { scopes: b.scopes });
  return { id: r.id, key };
});

route('POST', '/api/admin/api-keys/:id/revoke', async (ctx) => {
  need(ctx, 'api.manage');
  const [r] = await ctx.q.query<{ name: string }>(`UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING name`, [ctx.params.id]);
  if (!r) fail(404, 'Key not found or already revoked');
  await audit(ctx.q, ctx, 'revoke', 'api_keys', ctx.params.id, `Revoked API key "${r.name}"`);
  return { ok: true };
});
