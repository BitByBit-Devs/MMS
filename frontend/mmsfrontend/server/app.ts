/**
 * Entry point for every /api request: finds the route, checks who is calling, applies CSRF and
 * permission rules, and turns errors into clear JSON.
 */
import type { ZodType } from 'zod';
import { loadSession } from './auth.js';
import { db } from './db.js';
import { clientIp, errorResponse, fail, json, match, readBody, type Ctx } from './http.js';
import { loadApiKey } from './modules/apikeys.js';

// Register every module's routes
import './auth.js';
import './modules/people.js';
import './modules/groups.js';
import './modules/events.js';
import './modules/finance.js';
import './modules/admin.js';
import './modules/dashboard.js';
import './modules/apikeys.js';
import './modules/v1.js';
import './modules/assistant.js';
import './modules/importer.js';
import './modules/public.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Browser requests that change data must come from our own pages. */
function sameOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get('origin');
  if (origin) {
    const allowed = [url.origin, process.env.APP_URL].filter(Boolean).map((o) => o!.replace(/\/$/, ''));
    if (!allowed.includes(origin)) return false;
  }
  // A custom header can't be set by a plain cross-site form post
  return req.headers.get('x-mms-request') === '1';
}

export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  // Vercel rewrites /api/* to the single function with ?__route=…
  const rewritten = url.searchParams.get('__route');
  const path = rewritten !== null ? `/api/${rewritten.replace(/^\/+|\/+$/g, '')}` : url.pathname.replace(/\/+$/, '');
  url.searchParams.delete('__route');
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') {
    // Only the public v1 API is called cross-origin (from other apps' servers or browsers with a key)
    if (path.startsWith('/api/v1/'))
      return new Response(null, {
        status: 204,
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' },
      });
    return new Response(null, { status: 204 });
  }

  const found = match(method, path);
  if (found === 'method') return json(405, { error: 'Method not allowed' });
  if (!found) return json(404, { error: 'Not found' });
  const { route: r, params } = found;

  const out = new Headers();
  try {
    const q = await db();
    const ctx: Ctx = {
      req,
      url,
      method,
      ip: clientIp(req),
      ua: req.headers.get('user-agent') ?? '',
      params,
      out,
      query: url.searchParams,
      q,
      body: <T>(schema: ZodType<T>) => readBody(req, schema, r.maxBody),
    };

    if (r.auth === 'key') {
      ctx.apiKey = await loadApiKey(ctx);
      out.set('access-control-allow-origin', '*');
    } else {
      if (!SAFE.has(method) && !sameOrigin(req, url)) fail(403, 'This request was blocked for your safety. Reload the page and try again.');
      if (r.auth === 'user') {
        ctx.user = (await loadSession(ctx)) ?? undefined;
        if (!ctx.user) fail(401, 'Please sign in.');
        // Someone told to change their password can only do that (and sign out)
        if (ctx.user!.must_change_password && !['/api/auth/password', '/api/auth/me', '/api/auth/logout'].includes(path))
          fail(403, 'Please change your password first.', { code: 'change_password' });
      } else if (r.auth === 'mfa') {
        ctx.user = (await loadSession(ctx, true)) ?? undefined;
        if (!ctx.user) fail(401, 'Please sign in again.');
      }
    }

    const result = await r.handler(ctx);
    if (result instanceof Response) {
      out.forEach((v, k) => result.headers.append(k, v));
      return result;
    }
    return json(200, result ?? { ok: true }, out);
  } catch (e) {
    const res = errorResponse(e);
    out.forEach((v, k) => res.headers.append(k, v));
    if (r.auth === 'key') res.headers.set('access-control-allow-origin', '*');
    return res;
  } finally {
    // Demo mode runs in the browser, where a Response can't carry Set-Cookie: hand cookies over directly
    (globalThis as { __MMS_SET_COOKIE__?: (c: string[]) => void }).__MMS_SET_COOKIE__?.(out.getSetCookie());
  }
}
